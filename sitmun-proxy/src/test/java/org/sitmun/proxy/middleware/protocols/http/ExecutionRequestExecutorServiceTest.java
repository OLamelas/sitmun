package org.sitmun.proxy.middleware.protocols.http;

import static org.assertj.core.api.Assertions.assertThat;
import static org.sitmun.proxy.middleware.test.fixtures.AuthorizationProxyFixtures.*;
import static org.sitmun.proxy.middleware.test.fixtures.RecordedUpstream.*;

import java.nio.charset.StandardCharsets;
import okhttp3.mockwebserver.MockWebServer;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.TestInstance.Lifecycle;
import org.sitmun.proxy.middleware.service.RequestExecutorService;
import org.sitmun.proxy.middleware.service.UpstreamContentType;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.json.JacksonTester;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest
@AutoConfigureTestDatabase
@TestInstance(Lifecycle.PER_CLASS)
@DisplayName("Generic http requests tests")
class ExecutionRequestExecutorServiceTest {

  @Autowired private RequestExecutorService requestExecutorService;

  @Autowired private HttpClientFactoryService httpClientFactoryService;

  @SuppressWarnings("unused")
  private JacksonTester<Object> jsonTester;

  private final MockWebServer upstream = new MockWebServer();

  @BeforeAll
  void setup() throws Exception {
    JsonMapper objectMapper = new JsonMapper();
    JacksonTester.initFields(this, objectMapper);
    upstream.start();
  }

  @AfterAll
  void stopUpstream() throws Exception {
    upstream.close();
  }

  @BeforeEach
  void bindRequest() {
    RequestContextHolder.setRequestAttributes(
        new ServletRequestAttributes(new MockHttpServletRequest()));
  }

  @AfterEach
  void clearInterceptors() {
    httpClientFactoryService.removeAllInterceptors();
    RequestContextHolder.resetRequestAttributes();
  }

  /**
   * Public user access to the public WFS service.
   *
   * @throws Exception for unexpected failures
   */
  @Test
  @DisplayName("Request to a public WFS service")
  void publicWfs() throws Exception {
    upstream.enqueue(wfsGetFeature());
    ResponseEntity<Object> response =
        requestExecutorService.executeRequest("", wfsService(upstreamUrl(WFS_PATH), false));
    assertThat(response.getStatusCode().value()).isEqualTo(200);
    assertThat(UpstreamContentType.current()).isEqualTo("application/json;charset=UTF-8");
    Object body = response.getBody();
    assertThat(body).isNotNull().isInstanceOf(byte[].class);
    String text = new String((byte[]) body, StandardCharsets.UTF_8);
    assertThat(jsonTester.parse(text)).extracting("totalFeatures").isEqualTo(294);
    var request = upstream.takeRequest();
    assertThat(request.getRequestUrl().encodedPath()).isEqualTo(WFS_PATH);
    assertThat(request.getRequestUrl().queryParameter("typename")).isEqualTo("grid:gridp_250");
  }

  private String upstreamUrl(String path) {
    return upstream.url(path).toString();
  }
}
