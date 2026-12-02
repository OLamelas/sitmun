package org.sitmun.authorization.editing;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Test;

class WfsSaveReceiptsTest {
  private static final String REQUEST = """
      <w:Transaction xmlns:w="http://www.opengis.net/wfs/2.0" xmlns:f="http://www.opengis.net/fes/2.0" xmlns:a="urn:addresses">
        <w:Insert><a:address/></w:Insert>
        <w:Update typeName="a:address"><f:Filter><f:ResourceId rid="address.8"/></f:Filter></w:Update>
      </w:Transaction>
      """;
  private static final String RESPONSE = """
      <w:TransactionResponse xmlns:w="http://www.opengis.net/wfs/2.0" xmlns:f="http://www.opengis.net/fes/2.0">
        <w:TransactionSummary><w:totalInserted>1</w:totalInserted><w:totalUpdated>1</w:totalUpdated></w:TransactionSummary>
        <w:InsertResults><w:Feature><f:ResourceId rid="address.9"/></w:Feature></w:InsertResults>
      </w:TransactionResponse>
      """;

  @Test
  void usesDefinitiveInsertIdAndOnlyExactUpdateFilter() throws Exception {
    assertThat(WfsSaveReceipts.confirmedIds(REQUEST, RESPONSE.getBytes(StandardCharsets.UTF_8)))
        .containsExactlyInAnyOrder("address.8", "address.9");
  }

  @Test
  void blocksAnAuthorizedUpdateUntilItsResponseConfirmsTheSave() {
    var receipts = new WfsSaveReceipts();
    var scope = new WfsActions.Scope("alice", 1, 2, 3, "address.8");
    String reservation = receipts.reserve("alice", 1, 2, 3, REQUEST);
    assertThat(receipts.uncertain(scope)).isTrue();

    receipts.record("alice", 1, 2, 3,
        new WfsSaveReceipts.Transaction(REQUEST, java.util.Base64.getEncoder()
            .encodeToString(RESPONSE.getBytes(StandardCharsets.UTF_8)), reservation));

    assertThat(receipts.uncertain(scope)).isFalse();
    assertThat(receipts.confirmed(scope)).isTrue();
    var untouched = new WfsActions.Scope("alice", 1, 2, 3, "address.10");
    assertThat(receipts.uncertain(untouched)).isFalse();
    assertThat(receipts.confirmed(untouched)).isFalse();
  }

  @Test
  void anOlderResponseCannotClearANewerUncertainUpdate() {
    var receipts = new WfsSaveReceipts();
    var scope = new WfsActions.Scope("alice", 1, 2, 3, "address.8");
    String first = receipts.reserve("alice", 1, 2, 3, REQUEST);
    String second = receipts.reserve("alice", 1, 2, 3, REQUEST);
    var response = java.util.Base64.getEncoder().encodeToString(RESPONSE.getBytes(StandardCharsets.UTF_8));

    receipts.record("alice", 1, 2, 3, new WfsSaveReceipts.Transaction(REQUEST, response, first));
    assertThat(receipts.uncertain(scope)).isTrue();
    assertThat(receipts.confirmed(scope)).isFalse();

    receipts.record("alice", 1, 2, 3, new WfsSaveReceipts.Transaction(REQUEST, response, second));
    assertThat(receipts.uncertain(scope)).isFalse();
    assertThat(receipts.confirmed(scope)).isTrue();
  }

  @Test
  void blocksAllFeaturesWhenAnUpdateTargetCannotBeIdentifiedUntilConfirmedResponse() {
    var receipts = new WfsSaveReceipts();
    String request = """
        <w:Transaction xmlns:w="http://www.opengis.net/wfs/2.0" xmlns:f="http://www.opengis.net/fes/2.0">
          <w:Update><f:Filter><f:ResourceId rid="address.8"/><f:ResourceId rid="address.9"/></f:Filter></w:Update>
        </w:Transaction>
        """;
    String response = """
        <w:TransactionResponse xmlns:w="http://www.opengis.net/wfs/2.0">
          <w:TransactionSummary><w:totalUpdated>1</w:totalUpdated></w:TransactionSummary>
        </w:TransactionResponse>
        """;
    var scope = new WfsActions.Scope("alice", 1, 2, 3, "address.20");
    String reservation = receipts.reserve("alice", 1, 2, 3, request);
    assertThat(receipts.uncertain(scope)).isTrue();

    String incompleteResponse = response.replace("totalUpdated>1", "totalUpdated>0");
    receipts.record("alice", 1, 2, 3, new WfsSaveReceipts.Transaction(request,
        java.util.Base64.getEncoder().encodeToString(incompleteResponse.getBytes(StandardCharsets.UTF_8)), reservation));
    assertThat(receipts.uncertain(scope)).isTrue();

    receipts.record("alice", 1, 2, 3, new WfsSaveReceipts.Transaction(request,
        java.util.Base64.getEncoder().encodeToString(response.getBytes(StandardCharsets.UTF_8)), reservation));

    assertThat(receipts.uncertain(scope)).isFalse();
    assertThat(receipts.confirmed(scope)).isFalse();
  }

  @Test
  void refusesIncompleteTotalsAndAmbiguousIdentities() throws Exception {
    assertThat(WfsSaveReceipts.confirmedIds(REQUEST,
        RESPONSE.replace("totalUpdated>1", "totalUpdated>0").getBytes(StandardCharsets.UTF_8))).isEmpty();
    assertThat(WfsSaveReceipts.confirmedIds(REQUEST,
        RESPONSE.replace("address.9", "address.8").getBytes(StandardCharsets.UTF_8))).isEmpty();
    assertThat(WfsSaveReceipts.confirmedIds(REQUEST, "<ok/>".getBytes(StandardCharsets.UTF_8))).isEmpty();
  }
}
