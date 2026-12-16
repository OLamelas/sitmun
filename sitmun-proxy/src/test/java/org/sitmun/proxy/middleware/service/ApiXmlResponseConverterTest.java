package org.sitmun.proxy.middleware.service;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

class ApiXmlResponseConverterTest {

  private final ObjectMapper jsonMapper = new ObjectMapper();
  private final ApiXmlResponseConverter converter = new ApiXmlResponseConverter(jsonMapper);

  @Test
  void convertsRepeatedElementsToArraysAndKeepsAttributes() throws Exception {
    String xml =
        """
        <Consulta_DNPRCResult xmlns="http://www.catastro.meh.es/" version="1.0">
          <consulta><pc1>PC</pc1><pc2>A</pc2></consulta>
          <bico>
            <bi id="1"><dt><lo>CL</lo><lu>Mayor</lu></dt><ld><de>1</de></ld></bi>
            <bi id="2"><dt><lo>AV</lo><lu>Sol</lu></dt></bi>
          </bico>
          <control><cud>0</cud></control>
        </Consulta_DNPRCResult>
        """;

    JsonNode tree = jsonMapper.readTree(converter.toJson(xml.getBytes(UTF_8)));

    assertThat(tree.path("version").asString()).isEqualTo("1.0");
    assertThat(tree.path("consulta").path("pc1").asString()).isEqualTo("PC");
    assertThat(tree.path("bico").path("bi").isArray()).isTrue();
    assertThat(tree.path("bico").path("bi").get(0).path("id").asString()).isEqualTo("1");
    assertThat(tree.path("bico").path("bi").get(0).path("dt").path("lu").asString())
        .isEqualTo("Mayor");
    assertThat(tree.path("control").path("cud").asString()).isEqualTo("0");
  }

  @Test
  void leavesJsonResponsesUntouched() {
    assertThat(ApiXmlResponseConverter.isXml("{\"a\":1}".getBytes(UTF_8))).isFalse();
  }

  @Test
  void detectsXmlAfterWhitespaceAndBom() {
    assertThat(ApiXmlResponseConverter.isXml("\n  <root/>".getBytes(UTF_8))).isTrue();
    byte[] bom = new byte[] {(byte) 0xEF, (byte) 0xBB, (byte) 0xBF, '<', 'r', '/', '>'};
    assertThat(ApiXmlResponseConverter.isXml(bom)).isTrue();
  }

  @Test
  void rejectsDocumentsWithDoctypeToBlockExternalEntities() {
    String xml =
        """
        <?xml version="1.0"?>
        <!DOCTYPE root [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>
        <root>&xxe;</root>
        """;

    assertThatThrownBy(() -> converter.toJson(xml.getBytes(UTF_8)))
        .isInstanceOf(ApiXmlResponseConverter.InvalidApiXmlResponseException.class);
  }
}
