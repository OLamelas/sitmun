package org.sitmun.authorization.proxy.controllers;

import static org.sitmun.infrastructure.security.jwt.MobileTokenScopes.PROXY_REQUEST;
import static org.springframework.http.MediaType.APPLICATION_JSON_VALUE;

import java.util.List;
import lombok.RequiredArgsConstructor;
import org.sitmun.authorization.editing.WfsActions;
import org.sitmun.authorization.editing.WfsSaveReceipts;
import org.sitmun.authorization.proxy.service.ProxyDelegatedTokenAuthenticator;
import org.sitmun.authorization.proxy.service.ProxyDelegatedTokenAuthenticator.Outcome;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.json.JsonMapper;

@RestController
@RequestMapping("/api/config/proxy/wfs-actions")
@RequiredArgsConstructor
public class WfsActionConfigurationController {
  private static final JsonMapper JSON = JsonMapper.builder()
      .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
      .disable(DeserializationFeature.ACCEPT_FLOAT_AS_INT)
      .build();
  private final ProxyDelegatedTokenAuthenticator tokens;
  private final WfsActions actions;
  private final WfsSaveReceipts saves;

  public record Request(String featureId, String receipt, Integer actionTaskId, List<WfsActions.Item> items) {}

  @PostMapping(path = "/{app}/{territory}/{cartography}/saved", consumes = APPLICATION_JSON_VALUE)
  public org.springframework.http.ResponseEntity<Void> saved(@PathVariable int app, @PathVariable int territory,
      @PathVariable int cartography, @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
      @RequestBody WfsSaveReceipts.Transaction transaction) {
    var outcome = tokens.authenticate(tokens.extractBearer(authorization).orElse(null), List.of(PROXY_REQUEST));
    if (!(outcome instanceof Outcome.Success success)) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
    saves.record(success.result().username(), app, territory, cartography, transaction);
    return org.springframework.http.ResponseEntity.noContent().build();
  }

  @PostMapping(path = "/{app}/{territory}/{cartography}/{operation:verify|execute|reconcile}",
      consumes = APPLICATION_JSON_VALUE, produces = APPLICATION_JSON_VALUE)
  public Object execute(@PathVariable int app, @PathVariable int territory, @PathVariable int cartography,
      @PathVariable String operation, @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
      @RequestBody String body) {
    var outcome = tokens.authenticate(tokens.extractBearer(authorization).orElse(null), List.of(PROXY_REQUEST));
    if (!(outcome instanceof Outcome.Success success)) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
    try {
      if (body.length() > 1_048_576) throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE);
      var request = JSON.readValue(body, Request.class);
      if (request == null || request.featureId() == null || request.featureId().isBlank()) {
        throw new IllegalArgumentException("Specify a feature");
      }
      var scope = new WfsActions.Scope(success.result().username(), app, territory, cartography, request.featureId());
      if ("verify".equals(operation)) return actions.verify(scope, request.receipt());
      if (request.actionTaskId() == null) throw new IllegalArgumentException("Specify an action");
      return switch (operation) {
        case "execute" -> actions.execute(scope, request.receipt(), request.actionTaskId(), request.items());
        case "reconcile" -> actions.reconcile(scope, request.receipt(), request.actionTaskId());
        default -> throw new IllegalArgumentException("Unknown action request");
      };
    } catch (IllegalArgumentException | JacksonException invalid) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid WFS action request");
    }
  }
}
