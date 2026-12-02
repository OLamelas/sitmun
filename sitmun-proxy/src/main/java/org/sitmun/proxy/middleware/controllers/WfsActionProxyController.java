package org.sitmun.proxy.middleware.controllers;

import static org.sitmun.proxy.middleware.config.ProxyMiddlewareConstants.PROXY_MIDDLEWARE_KEY;
import static org.springframework.http.MediaType.APPLICATION_JSON_VALUE;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.client.HttpStatusCodeException;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestTemplate;

/** Bearer only. Cookies, caller-supplied SQL and caller-supplied destinations are never forwarded. */
@RestController
public class WfsActionProxyController {
  private static final String ROUTE = "/proxy/{app}/{territory}/WFS-ACTION/{cartography}/{operation:verify|execute|reconcile}";
  private final RestTemplate backend;
  private final String configUrl;
  private final String secret;

  public WfsActionProxyController(RestTemplate backend, @Value("${sitmun.backend.config.url}") String configUrl,
      @Value("${sitmun.backend.config.secret}") String secret) {
    this.backend = backend;
    this.configUrl = configUrl;
    this.secret = secret;
  }

  @GetMapping(ROUTE)
  public ResponseEntity<Void> rejectGet() {
    return ResponseEntity.status(405).allow(HttpMethod.POST).build();
  }

  @PostMapping(path = ROUTE, consumes = APPLICATION_JSON_VALUE, produces = APPLICATION_JSON_VALUE)
  public ResponseEntity<String> action(@PathVariable int app, @PathVariable int territory,
      @PathVariable int cartography, @PathVariable String operation,
      @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization,
      @RequestBody String body) {
    var token = AuthorizationBearerParser.parse(authorization, true);
    if (!token.valid() || token.token() == null) return ResponseEntity.status(401).build();
    if (body.length() > 1_048_576) return ResponseEntity.status(413).build();
    var headers = new HttpHeaders();
    headers.setBearerAuth(token.token());
    headers.setContentType(MediaType.APPLICATION_JSON);
    headers.set(PROXY_MIDDLEWARE_KEY, secret);
    try {
      var response = backend.exchange(configUrl.replaceFirst("/+$", "")
              + "/wfs-actions/{app}/{territory}/{cartography}/{operation}",
          HttpMethod.POST, new HttpEntity<>(body, headers), String.class, app, territory, cartography, operation);
      return ResponseEntity.status(response.getStatusCode()).contentType(MediaType.APPLICATION_JSON).body(response.getBody());
    } catch (HttpStatusCodeException error) {
      return ResponseEntity.status(error.getStatusCode()).build();
    } catch (RestClientException error) {
      return ResponseEntity.status(502).build();
    }
  }
}
