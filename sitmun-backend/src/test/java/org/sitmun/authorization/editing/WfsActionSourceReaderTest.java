package org.sitmun.authorization.editing;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.sitmun.administration.service.database.DatabaseConnectionService;
import org.sitmun.authorization.editing.WfsFieldQueries.Source;
import org.sitmun.authorization.proxy.dto.ConfigProxyDto;
import org.sitmun.authorization.proxy.service.ProxyConfigurationService;
import org.sitmun.authorization.proxy.service.RequestCoordinates;
import org.sitmun.authorization.proxy.protocols.wms.WmsPayloadDto;
import org.sitmun.domain.application.Application;
import org.sitmun.domain.task.Task;
import org.sitmun.domain.territory.Territory;
import tools.jackson.databind.json.JsonMapper;

class WfsActionSourceReaderTest {
  private final JsonMapper json = JsonMapper.builder().build();

  @Test
  void usesEmptyPathForRootAndDotPathsForPropertiesAndArrayIndexes() throws Exception {
    var response = json.readTree("""
        {"$":{"id":"0012"},"data":{"rows":[{"id":"0013"}]}}
        """);

    assertThat(WfsActionSourceReader.at(response, "")).isSameAs(response);
    assertThat(WfsActionSourceReader.at(response, "$").get("id").asText()).isEqualTo("0012");
    assertThat(WfsActionSourceReader.at(response, "data.rows.0.id").asText()).isEqualTo("0013");
  }

  @Test
  void composesKeysFromTemplatesAndRejectsIncompletePlaceholders() throws Exception {
    var row = json.readTree("""
        {"rc":{"pc1":"7467102","pc2":"FE0176N","car":"0001","cc1":"T","cc2":"Q"}}
        """);

    assertThat(WfsActionSourceReader.key(row, "rc.car")).isEqualTo("0001");
    assertThat(WfsActionSourceReader.key(row, "{rc.pc1}{rc.pc2}{rc.car}{rc.cc1}{rc.cc2}"))
        .isEqualTo("7467102FE0176N0001TQ");
    assertThat(WfsActionSourceReader.key(row, "{rc.pc1}-{rc.car}")).isEqualTo("7467102-0001");
    assertThat(WfsActionSourceReader.key(row, "{rc.missing}")).isNull();
    assertThat(WfsActionSourceReader.key(row, "{rc.car")).isNull();
    assertThat(WfsActionSourceReader.value(row, "{rc.pc1}-{rc.car}").asString()).isEqualTo("7467102-0001");
    assertThat(WfsActionSourceReader.value(row, "rc.car").asString()).isEqualTo("0001");
    assertThat(WfsActionSourceReader.value(row, "{rc.missing}")).isNull();
  }

  @Test
  void rejectsApiActionSourcesWithoutACompletenessDeclaration() {
    var configuration = mock(ProxyConfigurationService.class);
    var database = mock(DatabaseConnectionService.class);
    var http = mock(WfsMetadataResolver.class);
    var coordinates = new RequestCoordinates();
    coordinates.setApplication(Application.builder().id(1).build());
    coordinates.setTerritory(Territory.builder().id(2).build());
    when(configuration.getConfiguration(any(), anyLong(), any()))
        .thenReturn(ConfigProxyDto.builder().payload(WmsPayloadDto.builder().uri("https://example.test/data").build()).build());
    var reader = new WfsActionSourceReader(configuration, database, http, json);

    assertThatThrownBy(() -> reader.rows(new Source("API", 7, List.of(), "rows", "id", List.of()),
        Task.builder().id(7).build(), Map.of(), coordinates))
        .isInstanceOf(IllegalArgumentException.class)
        .hasMessageContaining("completeness is not declared");
    verifyNoInteractions(http);
  }

  @Test
  void readsHousingInsertValuesFromTheCompleteXmlResult() throws Exception {
    var configuration = mock(ProxyConfigurationService.class);
    var database = mock(DatabaseConnectionService.class);
    var http = mock(WfsMetadataResolver.class);
    var coordinates = new RequestCoordinates();
    coordinates.setApplication(Application.builder().id(1).build());
    coordinates.setTerritory(Territory.builder().id(2).build());
    when(configuration.getConfiguration(any(), anyLong(), any()))
        .thenReturn(ConfigProxyDto.builder().payload(WmsPayloadDto.builder().uri("https://example.test/data").build()).build());
    String xml = """
        <consulta_dnp xmlns="http://www.catastro.meh.es/">
          <control><cudnp>%s</cudnp></control>
          <lrcdnp><rcdnp>
            <rc><pc1>9164318</pc1><pc2>FE0196S</pc2><car>0001</car><cc1>R</cc1><cc2>J</cc2></rc>
            <debi><luso>Comercial</luso><sfc>71</sfc></debi>
          </rcdnp></lrcdnp>
        </consulta_dnp>
        """;
    when(http.fetchResponse(any(), anyString(), any()))
        .thenReturn(new WfsMetadataResolver.Fetched(xml.formatted(1).getBytes(StandardCharsets.UTF_8), false))
        .thenReturn(new WfsMetadataResolver.Fetched(xml.formatted(8).getBytes(StandardCharsets.UTF_8), false));
    var reader = new WfsActionSourceReader(configuration, database, http, json);
    var keyPath = "{rc.pc1}{rc.pc2}{rc.car}{rc.cc1}{rc.cc2}";
    var source = new Source("Cadastre", 7, List.of(), "lrcdnp.rcdnp", keyPath, List.of(), "control.cudnp");
    var task = Task.builder().id(7).build();
    var rows = reader.rows(source, task, Map.of(), coordinates);
    var row = rows.unique().get("9164318FE0196S0001RJ");

    assertThat(WfsActionSourceReader.scalar(WfsActionSourceReader.value(row, keyPath))).isEqualTo("9164318FE0196S0001RJ");
    assertThat(WfsActionSourceReader.scalar(WfsActionSourceReader.value(row, "debi.luso"))).isEqualTo("Comercial");
    assertThat(WfsActionSourceReader.scalar(WfsActionSourceReader.value(row, "debi.sfc"))).isEqualTo("71");
    var partial = new Source("Cadastre", 7, List.of(), "lrcdnp.rcdnp", keyPath, List.of());
    assertThat(reader.rows(partial, task, Map.of(), coordinates, false).unique())
        .containsKey("9164318FE0196S0001RJ");
    assertThatThrownBy(() -> reader.rows(source, task, Map.of(), coordinates))
        .isInstanceOf(IllegalArgumentException.class).hasMessage("Incomplete source");
    verifyNoInteractions(database);
  }
}
