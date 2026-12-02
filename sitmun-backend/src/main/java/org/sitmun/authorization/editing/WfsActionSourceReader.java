package org.sitmun.authorization.editing;

import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.sitmun.administration.service.database.DatabaseConnectionService;
import org.sitmun.authorization.editing.WfsFieldQueries.Source;
import org.sitmun.authorization.proxy.dto.ConfigProxyRequestDto;
import org.sitmun.authorization.proxy.dto.HttpPayloadDto;
import org.sitmun.authorization.proxy.protocols.jdbc.JdbcPayloadDto;
import org.sitmun.authorization.proxy.service.ProxyConfigurationService;
import org.sitmun.authorization.proxy.service.RequestCoordinates;
import org.sitmun.domain.task.Task;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Component
@RequiredArgsConstructor
class WfsActionSourceReader {
  private final ProxyConfigurationService configuration;
  private final DatabaseConnectionService database;
  private final WfsMetadataResolver http;
  private final ObjectMapper json;

  record Rows(Map<String, JsonNode> unique, Set<String> ambiguous) {}

  Rows rows(Source source, Task task, Map<String, String> inputs, RequestCoordinates coordinates)
      throws Exception {
    String type = task.getConnection() == null ? WfsQueryTaskContract.API_ROUTE : WfsQueryTaskContract.SQL_ROUTE;
    var request = ConfigProxyRequestDto.builder().appId(coordinates.getApplication().getId())
        .terId(coordinates.getTerritory().getId()).type(type).typeId(task.getId()).method("GET").parameters(inputs).build();
    var payload = configuration.getConfiguration(request, 0, coordinates).getPayload();
    JsonNode response;
    if (payload instanceof HttpPayloadDto) {
      // This configuration has no declaration that the API result contains every page.
      throw new IllegalArgumentException("API comparison completeness is not declared");
    } else if (payload instanceof JdbcPayloadDto sql) {
      var reply = database.executeBounded(task.getConnection(), sql.getSql(), sql.getParameters(), true);
      if (reply.truncated()) throw new IllegalArgumentException("Incomplete source");
      response = json.valueToTree(reply.rows());
    } else {
      throw new IllegalArgumentException("Unsupported source");
    }
    return index(at(response, source.itemsPath()), source.keyPath());
  }

  private WfsMetadataResolver.Fetched readHttp(HttpPayloadDto payload) throws Exception {
    var security = payload.getSecurity();
    var parameters = new LinkedHashMap<String, String>();
    if (payload.getParameters() != null) parameters.putAll(payload.getParameters());
    Map<String, String> headers = Map.of();
    if (security != null) {
      if (security.getQueryParams() != null) parameters.putAll(security.getQueryParams());
      headers = security.getHeaders() == null ? WfsMetadataResolver.basicHeaders(security.getUsername(),
          security.getPassword()) : security.getHeaders();
    }
    String query = parameters.entrySet().stream().map(entry -> encode(entry.getKey()) + "=" + encode(entry.getValue()))
        .collect(Collectors.joining("&"));
    URI uri = WfsQueryTaskContract.destination(payload.getUri());
    if (!query.isEmpty()) uri = WfsQueryTaskContract.destination(uri + (uri.getRawQuery() == null ? "?" : "&") + query);
    return http.fetchResponse(uri, "application/json", headers);
  }

  private static String encode(String value) {
    return URLEncoder.encode(value, StandardCharsets.UTF_8).replace("+", "%20");
  }

  private static Rows index(JsonNode rows, String keyPath) {
    if (rows == null || !rows.isArray() || rows.size() > 1000) throw new IllegalArgumentException("Invalid source response");
    var indexed = new LinkedHashMap<String, JsonNode>();
    var ambiguous = new java.util.HashSet<String>();
    for (var row : rows) {
      if (!row.isObject()) throw new IllegalArgumentException("Invalid source row");
      var key = at(row, keyPath);
      if (key != null && key.isString() && !key.asText().isBlank()) {
        if (indexed.putIfAbsent(key.asText(), row) != null) ambiguous.add(key.asText());
      }
    }
    ambiguous.forEach(indexed::remove);
    return new Rows(indexed, ambiguous);
  }

  static JsonNode at(JsonNode value, String path) {
    if (path.isEmpty()) return value;
    for (String key : path.split("\\.")) {
      if (value == null) return null;
      if (value.isObject()) {
        value = value.get(key);
      } else if (value.isArray() && key.matches("0|[1-9][0-9]*")) {
        try {
          value = value.get(Integer.parseInt(key));
        } catch (NumberFormatException exception) {
          return null;
        }
      } else {
        return null;
      }
    }
    return value;
  }

  static String scalar(JsonNode value) {
    if (value == null || !(value.isString() || value.isBoolean() || value.isNumber()) || value.asText().isBlank()) {
      throw new IllegalArgumentException("Missing or invalid scalar value");
    }
    return value.asText();
  }
}
