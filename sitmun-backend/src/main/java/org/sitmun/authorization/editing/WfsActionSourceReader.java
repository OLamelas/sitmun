package org.sitmun.authorization.editing;

import java.math.BigDecimal;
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
import org.sitmun.proxy.contract.ApiResponseReader;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.StringNode;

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
    return rows(source, task, inputs, coordinates, true);
  }

  Rows rows(Source source, Task task, Map<String, String> inputs, RequestCoordinates coordinates,
      boolean requireComplete) throws Exception {
    String type = task.getConnection() == null ? WfsQueryTaskContract.API_ROUTE : WfsQueryTaskContract.SQL_ROUTE;
    var request = ConfigProxyRequestDto.builder().appId(coordinates.getApplication().getId())
        .terId(coordinates.getTerritory().getId()).type(type).typeId(task.getId()).method("GET").parameters(inputs).build();
    var payload = configuration.getConfiguration(request, 0, coordinates).getPayload();
    JsonNode rows;
    if (payload instanceof HttpPayloadDto httpPayload) {
      if (requireComplete && source.countPath() == null) throw new IllegalArgumentException("API comparison completeness is not declared");
      WfsMetadataResolver.Fetched fetched = readHttp(httpPayload);
      if (fetched.truncated()) throw new IllegalArgumentException("Incomplete source");
      JsonNode response = ApiResponseReader.read(fetched.body(), json);
      rows = at(response, source.itemsPath());
      if (rows == null || rows.isNull()) rows = json.createArrayNode();
      else if (rows.isObject()) rows = json.createArrayNode().add(rows);
      if (requireComplete && !matchesCount(at(response, source.countPath()), rows.size())) {
        throw new IllegalArgumentException("Incomplete source");
      }
    } else if (payload instanceof JdbcPayloadDto sql) {
      var reply = database.executeBounded(task.getConnection(), sql.getSql(), sql.getParameters(), true);
      if (reply.truncated()) throw new IllegalArgumentException("Incomplete source");
      rows = at(json.valueToTree(reply.rows()), source.itemsPath());
    } else {
      throw new IllegalArgumentException("Unsupported source");
    }
    return index(rows, source.keyPath());
  }

  private static boolean matchesCount(JsonNode count, int size) {
    if (count == null) return false;
    BigDecimal expected = BigDecimal.valueOf(size);
    if (count.isNumber()) return count.decimalValue().compareTo(expected) == 0;
    String text = count.asText().trim();
    return count.isString() && text.matches("[0-9]+") && new BigDecimal(text).compareTo(expected) == 0;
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
    return http.fetchResponse(uri, "application/json,application/xml,text/xml", headers);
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
      String key = key(row, keyPath);
      if (key != null) {
        if (indexed.putIfAbsent(key, row) != null) ambiguous.add(key);
      }
    }
    ambiguous.forEach(indexed::remove);
    return new Rows(indexed, ambiguous);
  }

  static String key(JsonNode row, String keyPath) {
    if (keyPath == null || keyPath.isEmpty()) return null;
    if (!keyPath.contains("{") && !keyPath.contains("}")) {
      JsonNode value = at(row, keyPath);
      return value != null && value.isString() && !value.asText().isBlank() ? value.asText() : null;
    }
    StringBuilder result = new StringBuilder();
    int index = 0;
    while (index < keyPath.length()) {
      if (keyPath.charAt(index) == '{') {
        int close = keyPath.indexOf('}', index + 1);
        if (close < 0) return null;
        JsonNode value = at(row, keyPath.substring(index + 1, close));
        if (value == null || !value.isString() || value.asText().isBlank()) return null;
        result.append(value.asText());
        index = close + 1;
      } else {
        int open = keyPath.indexOf('{', index);
        int end = open < 0 ? keyPath.length() : open;
        if (keyPath.substring(index, end).indexOf('}') >= 0) return null;
        result.append(keyPath, index, end);
        index = end;
      }
    }
    return result.toString().isBlank() ? null : result.toString();
  }

  /** Reads a field path, or evaluates a composite template path into its concatenated text. */
  static JsonNode value(JsonNode row, String path) {
    if (path != null && (path.contains("{") || path.contains("}"))) {
      String key = key(row, path);
      return key == null ? null : StringNode.valueOf(key);
    }
    return at(row, path);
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
