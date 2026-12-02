package org.sitmun.administration.controller;

import static org.sitmun.domain.DomainConstants.Tasks.TASK_TYPE_ID_QUERY;

import java.util.Comparator;
import java.util.List;
import java.util.Objects;
import java.util.stream.StreamSupport;
import lombok.RequiredArgsConstructor;
import org.sitmun.authorization.editing.WfsActionTaskContract;
import org.sitmun.authorization.editing.WfsQueryTaskContract;
import org.sitmun.authorization.editing.WfsQueryProfile;
import org.sitmun.domain.task.TaskRepository;
import org.springframework.data.rest.webmvc.BasePathAwareController;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseBody;

@BasePathAwareController
@RequiredArgsConstructor
public class WfsQueryCatalogController {
  private final TaskRepository tasks;
  private final WfsQueryTaskContract queries;
  private final WfsActionTaskContract actions;
  private final WfsQueryProfile profile;

  @GetMapping("/wfs-query-catalog")
  @PreAuthorize("hasRole('ADMIN')")
  @ResponseBody
  @Transactional(readOnly = true)
  public List<WfsQueryTaskContract.Query> catalog() {
    return StreamSupport.stream(tasks.findAllByTypeId(TASK_TYPE_ID_QUERY).spliterator(), false)
        .map(queries::describe).filter(Objects::nonNull)
        .sorted(Comparator.comparing(WfsQueryTaskContract.Query::name, String.CASE_INSENSITIVE_ORDER))
        .toList();
  }

  @GetMapping("/wfs-action-catalog")
  @PreAuthorize("hasRole('ADMIN')")
  @ResponseBody
  @Transactional(readOnly = true)
  public List<WfsActionTaskContract.ActionTask> actions() {
    return StreamSupport.stream(tasks.findAllByTypeId(TASK_TYPE_ID_QUERY).spliterator(), false)
        .map(actions::describe).filter(Objects::nonNull)
        .sorted(Comparator.comparing(WfsActionTaskContract.ActionTask::name, String.CASE_INSENSITIVE_ORDER))
        .toList();
  }

  @GetMapping("/cartographies/{id}/wfs-query-conflicts")
  @PreAuthorize("hasRole('ADMIN')")
  @ResponseBody
  @Transactional(readOnly = true)
  public List<String> conflicts(@PathVariable Integer id, @RequestParam String featureType) {
    return profile.possibleConflicts(tasks.findByCartographyId(id), id, featureType);
  }
}
