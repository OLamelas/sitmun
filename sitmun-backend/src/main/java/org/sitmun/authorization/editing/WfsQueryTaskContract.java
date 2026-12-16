package org.sitmun.authorization.editing;

import static org.sitmun.domain.DomainConstants.Tasks.*;

import java.net.URI;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import org.sitmun.authorization.proxy.sql.SqlPlaceholderScanner;
import org.sitmun.authorization.proxy.sql.SqlScan;
import org.sitmun.authorization.proxy.sql.SqlTaskBinder;
import org.sitmun.domain.task.Task;
import org.sitmun.domain.task.parameter.TaskParameter;
import org.sitmun.domain.task.parameter.TaskParameterProcessor;
import org.sitmun.infrastructure.util.UriTemplateExpander;
import org.sitmun.infrastructure.variables.SystemVariableResolver;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

/** Read eligibility and parameter contract, shared by configuration and execution. */
@Component
@RequiredArgsConstructor
public class WfsQueryTaskContract {
  public static final String SQL_ROUTE = "WFS-SQL";
  public static final String API_ROUTE = "WFS-API";
  private static final Pattern AUTHORITY = Pattern.compile("(?i)^https?://[^/?#{}]+");
  private static final Pattern SIMPLE_TEMPLATE = Pattern.compile("\\{([A-Za-z_][A-Za-z0-9_]*)}");
  private final TaskParameterProcessor processor;
  private final SystemVariableResolver systemVariables;

  public record Parameter(String name, boolean required, String dataType) {}
  public record Query(int id, String name, String scope, List<Parameter> parameters) {}

  public Query describe(Task task) {
    var properties = task.getProperties();
    if (properties == null || WfsActionTaskContract.marked(task) || !(properties.get(PROPERTY_COMMAND) instanceof String command)
        || command.isBlank()) return null;
    boolean sql = isSqlQueryTask(task);
    if (!sql && !isReadApi(task, properties)) return null;

    Map<String, TaskParameter> declared = new LinkedHashMap<>();
    for (TaskParameter parameter : processor.parse(task)) {
      if (declared.putIfAbsent(parameter.name(), parameter) != null) return null;
    }
    try {
      var systemNames = systemVariables.getAvailableVariables().keySet();
      var used = sql ? usedSqlParameters(command, declared.keySet(), systemNames)
          : templateParameters(command);
      if (used == null || !declared.keySet().containsAll(used)) return null;
      List<Parameter> inputs = new ArrayList<>();
      for (TaskParameter parameter : declared.values()) {
        if (sql && !used.contains(parameter.name())) continue;
        boolean defaultValue = StringUtils.hasText(parameter.rawValue());
        if (parameter.providedFlag() && !defaultValue) return null;
        if (!processor.classify(parameter).isClientAllowed()) {
          if (sql && SystemVariableResolver.containsSystemVariables(parameter.rawValue())) return null;
          continue;
        }
        boolean required = sql ? SqlTaskBinder.needsClientValue(parameter)
            : !defaultValue && (used.contains(parameter.name()) || Boolean.TRUE.equals(parameter.required()));
        if (reserved(parameter.name()) || systemNames.contains(parameter.name())
            || PARAM_TYPE_BODY.equalsIgnoreCase(parameter.type())) {
          if (required) return null;
          continue;
        }
        inputs.add(new Parameter(parameter.name(), required, sql ? SqlTaskBinder.dataType(parameter) : "string"));
      }
      return new Query(task.getId(), task.getName(), sql ? SCOPE_SQL : SCOPE_API, List.copyOf(inputs));
    } catch (RuntimeException ex) {
      return null; // A broken or legacy incompatible query must not break the editing profile.
    }
  }

  public static boolean route(String type) {
    return SQL_ROUTE.equalsIgnoreCase(type) || API_ROUTE.equalsIgnoreCase(type);
  }

  public static URI destination(String value) {
    URI uri = URI.create(value);
    if (!Set.of("http", "https").contains(uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT))
        || uri.getHost() == null || uri.getUserInfo() != null || uri.getFragment() != null) {
      throw new IllegalArgumentException("Incompatible web query destination");
    }
    return uri;
  }

  private static boolean isReadApi(Task task, Map<String, Object> properties) {
    return isWebApiQuery(task)
        && SCOPE_WEB_API_QUERY.equalsIgnoreCase(String.valueOf(properties.get(PROPERTY_SCOPE)))
        && empty(properties.get(PROPERTY_BODY))
        && empty(properties.get(PROPERTY_FILENAME))
        && readableResponseMime(properties.get(PROPERTY_MIME_TYPE));
  }

  /**
   * The proxy middleware converts XML to JSON, so both JSON and XML responses are readable. Other
   * formats (images, PDF, CSV…) have no path contract and are rejected.
   */
  private static boolean readableResponseMime(Object value) {
    if (empty(value)) {
      return true;
    }
    String mime = String.valueOf(value).toLowerCase(Locale.ROOT).trim();
    int parameters = mime.indexOf(';');
    if (parameters >= 0) {
      mime = mime.substring(0, parameters).trim();
    }
    return mime.equals("application/json")
        || mime.endsWith("+json")
        || mime.equals("application/xml")
        || mime.equals("text/xml")
        || mime.endsWith("+xml");
  }

  private static boolean empty(Object value) {
    return value == null || value instanceof String text && text.isBlank();
  }

  private static Set<String> templateParameters(String command) {
    templateDestination(command);
    String template = command.replaceAll("#\\{[^}]+}", "value");
    if (SIMPLE_TEMPLATE.matcher(template).replaceAll("value").matches("(?s).*[{}].*")) {
      throw new IllegalArgumentException("Only simple named API templates are supported");
    }
    return UriTemplateExpander.getVariableNames(template);
  }

  public static URI templateDestination(String command) {
    // Keep the destination's authority fixed. Template expansion is allowed only in path/query.
    var prefix = AUTHORITY.matcher(command);
    if (!prefix.find() || prefix.end() < command.length() && "/?".indexOf(command.charAt(prefix.end())) < 0) {
      throw new IllegalArgumentException("The web query must have a fixed HTTP(S) destination");
    }
    return destination(prefix.group());
  }

  public static void validatePathInputs(String template, Map<String, String> parameters) {
    String path = template.split("\\?", 2)[0];
    var variables = SIMPLE_TEMPLATE.matcher(path);
    while (variables.find()) {
      String value = parameters.get(variables.group(1));
      if (value == null || value.contains("/") || value.contains("\\") || value.contains("%")
          || value.equals(".") || value.equals("..")) {
        throw new IllegalArgumentException("Invalid API path input");
      }
    }
  }

  private static Set<String> usedSqlParameters(String sql, Set<String> declared, Set<String> system) {
    var scan = SqlPlaceholderScanner.scan(sql, declared, system);
    if (scan.violations().stream().anyMatch(v -> !SqlPlaceholderScanner.UNUSED.equals(v.code()))) return null;
    return scan.placements().stream().filter(p -> p.kind() == SqlScan.Kind.CLIENT)
        .map(SqlScan.Placement::name).collect(java.util.stream.Collectors.toSet());
  }

  private static boolean reserved(String name) {
    return Set.of("limit", "offset", "__proto__", "prototype", "constructor").contains(name.toLowerCase(Locale.ROOT));
  }
}
