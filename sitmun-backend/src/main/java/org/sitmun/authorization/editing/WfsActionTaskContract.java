package org.sitmun.authorization.editing;

import static org.sitmun.domain.DomainConstants.Tasks.*;

import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.sitmun.authorization.proxy.sql.SqlPlaceholderScanner;
import org.sitmun.authorization.proxy.sql.SqlTaskBinder;
import org.sitmun.domain.task.Task;
import org.sitmun.domain.task.parameter.TaskParameter;
import org.sitmun.domain.task.parameter.TaskParameterProcessor;
import org.sitmun.infrastructure.variables.SystemVariableResolver;
import org.springframework.stereotype.Component;

@Component
@RequiredArgsConstructor
public class WfsActionTaskContract {
  public static final String MARKER = "wfsWriteEnabled";
  private final TaskParameterProcessor parameters;
  private final SystemVariableResolver variables;

  public static boolean marked(Task task) {
    return task.getProperties() != null && Boolean.TRUE.equals(task.getProperties().get(MARKER));
  }

  public record ActionTask(int id, String name, List<WfsQueryTaskContract.Parameter> parameters) {}

  public ActionTask describe(Task task) {
    if (!marked(task) || !isSqlQueryTask(task) || !postgres(task)
        || !(task.getProperties().get(PROPERTY_COMMAND) instanceof String sql)) return null;
    var declared = parameters.parse(task);
    Set<String> names = new LinkedHashSet<>();
    if (declared.stream().anyMatch(parameter -> !names.add(parameter.name()))) return null;
    var scan = SqlPlaceholderScanner.scanWrite(sql, names, variables.getAvailableVariables().keySet());
    if (!safeStatement(sql) || !scan.violations().isEmpty()) return null;
    var client = declared.stream().filter(parameter -> parameters.classify(parameter).isClientAllowed())
        .map(parameter -> new WfsQueryTaskContract.Parameter(parameter.name(), SqlTaskBinder.needsClientValue(parameter),
            SqlTaskBinder.dataType(parameter))).toList();
    if (declared.stream().anyMatch(WfsActionTaskContract::invalidValue) || client.isEmpty()) return null;
    return new ActionTask(task.getId(), task.getName(), client);
  }

  // The write editor intentionally accepts a single PostgreSQL DML statement.
  // Exclude forms with different quoting or comment rules from the shared scanner.
  public static boolean safeStatement(String sql) {
    return sql != null && sql.stripLeading().matches("(?is)^(INSERT|UPDATE|DELETE)\\b.*")
        && !sql.contains(";") && !sql.contains("\\") && !sql.contains("/*") && !sql.contains("--")
        && !sql.matches("(?s).*\\$(?:[a-zA-Z_][a-zA-Z_\\d]*)?\\$.*");
  }

  public static boolean postgres(Task task) {
    var connection = task.getConnection();
    return connection != null && "org.postgresql.Driver".equals(connection.getDriver())
        && connection.getUrl() != null && connection.getUrl().startsWith("jdbc:postgresql:");
  }

  private static boolean invalidValue(TaskParameter parameter) {
    return parameter.rawValue() != null && parameter.rawValue().contains("#{")
        || parameter.providedFlag() && (parameter.rawValue() == null || parameter.rawValue().isBlank());
  }
}
