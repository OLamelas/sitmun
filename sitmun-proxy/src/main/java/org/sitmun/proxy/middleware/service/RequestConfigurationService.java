package org.sitmun.proxy.middleware.service;

import static org.sitmun.proxy.middleware.config.ProxyMiddlewareConstants.PROXY_MIDDLEWARE_KEY;
import static org.sitmun.proxy.middleware.dto.ProxyProblemResponses.backendAuthorizationFailure;
import static org.sitmun.proxy.middleware.dto.ProxyProblemResponses.backendFailure;
import static org.sitmun.proxy.middleware.dto.ProxyProblemResponses.backendUnavailable;
import static org.sitmun.proxy.middleware.dto.ProxyProblemResponses.emptyBackendConfiguration;
import static org.sitmun.proxy.middleware.dto.ProxyProblemResponses.invalidWfsApiResponse;

import java.util.Locale;
import java.util.Map;
import java.util.Base64;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import jakarta.annotation.PreDestroy;
import lombok.extern.slf4j.Slf4j;
import org.sitmun.proxy.middleware.dto.ConfigProxyDto;
import org.sitmun.proxy.middleware.dto.ConfigProxyRequestDto;
import org.sitmun.proxy.middleware.dto.PayloadDto;
import org.sitmun.proxy.middleware.protocols.jdbc.JdbcPayloadDto;
import org.sitmun.proxy.middleware.protocols.wms.WmsPayloadDto;
import org.sitmun.proxy.middleware.servicecheck.ProxyCheckSubject;
import org.sitmun.proxy.middleware.utils.logging.SensitiveDataMasking;
import org.sitmun.upstream.signal.RequestContext;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestTemplate;
import tools.jackson.databind.ObjectMapper;

@Service
@Slf4j
public class RequestConfigurationService {

  private final RestTemplate restTemplate;
  private final RequestExecutorService requestExecutorService;
  private final ObjectMapper objectMapper;
  private final ApiXmlResponseConverter wfsApiResponseConverter;
  private final ThreadPoolExecutor wfsReceipts = new ThreadPoolExecutor(0, 2, 30, TimeUnit.SECONDS,
      new ArrayBlockingQueue<>(16), new ThreadPoolExecutor.CallerRunsPolicy());

  @Value("${sitmun.backend.config.url}")
  private String configUrl;

  @Value("${sitmun.backend.config.secret}")
  private String secret;

  public RequestConfigurationService(
      RestTemplate restTemplate,
      RequestExecutorService requestExecutorService,
      ObjectMapper objectMapper,
      ApiXmlResponseConverter wfsApiResponseConverter) {
    this.restTemplate = restTemplate;
    this.requestExecutorService = requestExecutorService;
    this.objectMapper = objectMapper;
    this.wfsApiResponseConverter = wfsApiResponseConverter;
  }

  public ResponseEntity<?> doRequest(
      Integer appId,
      Integer terId,
      String type,
      Integer typeId,
      String token,
      Map<String, String> params,
      String url,
      String body) {
    return doRequest(appId, terId, type, typeId, null, token, params, url, body);
  }

  public ResponseEntity<?> doRequest(
      Integer appId,
      Integer terId,
      String type,
      Integer typeId,
      Integer cartographyId,
      String token,
      Map<String, String> params,
      String url,
      String body) {
    String method = body == null ? "GET" : "POST";
    ConfigProxyRequestDto configProxyRequest =
        new ConfigProxyRequestDto(appId, terId, type, typeId, method, params, body, cartographyId);
    log.debug(
        "Proxy config request: appId={} terId={} type={} typeId={} method={} paramKeys={} "
            + "upstreamRequestBodyPresent={} authorizationPresent={}",
        appId,
        terId,
        type,
        typeId,
        method,
        params == null ? 0 : params.size(),
        body != null,
        StringUtils.hasText(token));

    ResponseEntity<?> response = configRequest(configProxyRequest, token);
    if (response.getStatusCode().value() == 200) {

      ConfigProxyDto configProxyDto = (ConfigProxyDto) response.getBody();
      log.debug(
          "Proxy config response: status=200 configType={} exp={} payloadKind={} detail={}",
          configProxyDto != null ? configProxyDto.getType() : null,
          configProxyDto != null ? configProxyDto.getExp() : 0,
          configProxyDto != null && configProxyDto.getPayload() != null
              ? configProxyDto.getPayload().getClass().getSimpleName()
              : "null",
          describePayloadForLog(configProxyDto != null ? configProxyDto.getPayload() : null));

      if (configProxyDto != null) {
        log.info("Requesting data from the final service");
        ProxyCheckSubject.set(subjectFor(appId, type, typeId));
        try {
          ResponseEntity<?> result =
              "WFS-API".equalsIgnoreCase(type)
                  ? requestExecutorService.executeRequest(url, configProxyDto.getPayload(), true)
                  : requestExecutorService.executeRequest(url, configProxyDto.getPayload());
          ResponseEntity<?> normalized =
              "WFS-API".equalsIgnoreCase(type) ? convertWfsApiResponse(result) : result;
          recordWfsSave(
              configProxyRequest, token, normalized, configProxyDto.getWfsSaveReservation());
          return normalized;
        } finally {
          ProxyCheckSubject.clear();
        }
      } else {
        return emptyBackendConfiguration();
      }
    } else {
      return response;
    }
  }

  @PreDestroy
  void stopWfsReceiptDelivery() { wfsReceipts.shutdown(); }

  private ResponseEntity<?> convertWfsApiResponse(ResponseEntity<?> result) {
    if (!result.getStatusCode().is2xxSuccessful()
        || !(result.getBody() instanceof byte[] body)
        || !ApiXmlResponseConverter.isXml(body)) {
      return result;
    }
    try {
      byte[] json = wfsApiResponseConverter.toJson(body);
      UpstreamContentType.remember(MediaType.APPLICATION_JSON_VALUE);
      HttpHeaders headers = new HttpHeaders();
      headers.putAll(result.getHeaders());
      headers.remove(HttpHeaders.CONTENT_LENGTH);
      return new ResponseEntity<>(json, headers, result.getStatusCode());
    } catch (ApiXmlResponseConverter.InvalidApiXmlResponseException ex) {
      UpstreamContentType.remember(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
      return invalidWfsApiResponse();
    }
  }

  private void recordWfsSave(ConfigProxyRequestDto request, String token, ResponseEntity<?> result,
      String reservationId) {
    if (!"WFS".equalsIgnoreCase(request.getType()) || request.getCartographyId() == null
        || !StringUtils.hasText(token) || !"POST".equals(request.getMethod())
        || request.getRequestBody() == null || !result.getStatusCode().is2xxSuccessful()
        || !(result.getBody() instanceof byte[] body) || body.length > 1_048_576) return;
    wfsReceipts.execute(() -> {
      var headers = new HttpHeaders();
      headers.setBearerAuth(token);
      headers.set(PROXY_MIDDLEWARE_KEY, secret);
      headers.setContentType(org.springframework.http.MediaType.APPLICATION_JSON);
      var content = new java.util.LinkedHashMap<String, String>();
      content.put("request", request.getRequestBody());
      content.put("responseBase64", Base64.getEncoder().encodeToString(body));
      if (reservationId != null) content.put("reservationId", reservationId);
      try {
        restTemplate.exchange(configUrl.replaceFirst("/+$", "") + "/wfs-actions/{app}/{territory}/{cartography}/saved",
            HttpMethod.POST, new HttpEntity<>(content, headers), Void.class,
            request.getAppId(), request.getTerId(), request.getCartographyId());
      } catch (Exception failure) {
        log.debug("WFS receipt was not delivered: {}", failure.getClass().getSimpleName());
      }
    });
  }

  private ResponseEntity<?> configRequest(ConfigProxyRequestDto configRequest, String token) {
    HttpHeaders requestHeaders = new HttpHeaders();
    requestHeaders.add(PROXY_MIDDLEWARE_KEY, this.secret);
    if (StringUtils.hasText(token)) {
      requestHeaders.setBearerAuth(token);
    }
    log.debug(
        "Calling backend config: outboundHeaders={} authorizationPresent={} requestBodyPresent={}",
        SensitiveDataMasking.formatMaskedMap(Map.of(PROXY_MIDDLEWARE_KEY, secret)),
        StringUtils.hasText(token),
        StringUtils.hasText(configRequest.getRequestBody()));
    HttpEntity<ConfigProxyRequestDto> httpEntity = new HttpEntity<>(configRequest, requestHeaders);
    try {
      return restTemplate.exchange(configUrl, HttpMethod.POST, httpEntity, ConfigProxyDto.class);
    } catch (HttpClientErrorException e) {
      if (e.getStatusCode().value() == 401 || e.getStatusCode().value() == 403) {
        log.warn(
            "Backend configuration request rejected with status {}", e.getStatusCode().value());
        return backendAuthorizationFailure(e, objectMapper);
      }
      log.error("Backend configuration request failed with status {}", e.getStatusCode().value());
      return backendFailure(HttpStatus.valueOf(e.getStatusCode().value()));
    } catch (Exception e) {
      log.error(
          "Backend configuration request failed with exception type {}",
          e.getClass().getSimpleName());
      return backendUnavailable();
    }
  }

  public static ProxyCheckSubject subjectFor(Integer appId, String type, Integer typeId) {
    if (appId == null || type == null || typeId == null) {
      return null;
    }
    String protocol = type.toUpperCase(Locale.ROOT);
    if (!RequestContext.isOgcProtocol(protocol)) {
      return null;
    }
    return new ProxyCheckSubject(typeId.longValue(), appId.longValue(), protocol);
  }

  private static String describePayloadForLog(PayloadDto payload) {
    if (payload == null) {
      return "null";
    }
    if (payload instanceof WmsPayloadDto wms) {
      var sec = wms.getSecurity();
      return "method="
          + wms.getMethod()
          + ", "
          + (sec == null ? "security=null" : sec.describeForLog());
    }
    if (payload instanceof JdbcPayloadDto) {
      return "jdbc payload (credentials omitted)";
    }
    return payload.getClass().getSimpleName();
  }
}
