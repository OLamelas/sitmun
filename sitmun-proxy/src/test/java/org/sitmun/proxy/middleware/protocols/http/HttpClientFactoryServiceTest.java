package org.sitmun.proxy.middleware.protocols.http;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.fail;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import java.net.InetAddress;
import java.util.List;
import javax.net.ssl.SSLHandshakeException;
import javax.net.ssl.X509TrustManager;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.tls.HandshakeCertificates;
import okhttp3.tls.HeldCertificate;
import org.assertj.core.util.Lists;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

@DisplayName("HttpClientFactory tests")
class HttpClientFactoryServiceTest {

  private static final String LOOPBACK = "127.0.0.1";

  private MockWebServer selfSigned;

  @BeforeEach
  void startSelfSignedServer() throws Exception {
    HeldCertificate certificate =
        new HeldCertificate.Builder().addSubjectAlternativeName(LOOPBACK).build();
    HandshakeCertificates server =
        new HandshakeCertificates.Builder().heldCertificate(certificate).build();
    selfSigned = new MockWebServer();
    selfSigned.useHttps(server.sslSocketFactory(), false);
    selfSigned.enqueue(new MockResponse());
    selfSigned.start(InetAddress.getByName(LOOPBACK), 0);
  }

  // Pin IPv4: "localhost" also resolves to ::1, which the server does not listen on.
  private String selfSignedUrl() {
    return selfSigned.url("/").newBuilder().host(LOOPBACK).build().toString();
  }

  @AfterEach
  void stopSelfSignedServer() throws Exception {
    selfSigned.close();
  }

  @Test
  @DisplayName("Without unsafe-allowed-hosts the factory checks the certificate")
  void defaultChecksTheCertificate() {
    new ApplicationContextRunner()
        .withBean(HttpClientFactoryService.class)
        .run(
            context -> {
              HttpClientFactoryService client = context.getBean(HttpClientFactoryService.class);
              OkHttpClient http = client.getClient("upstream.example");
              X509TrustManager trustManager = http.x509TrustManager();
              assertThat(trustManager.getAcceptedIssuers()).isNotEmpty();
            });
  }

  @Test
  @DisplayName("Fail with SSLHandshakeException")
  void failWithSSLHandshakeException() {
    String url = selfSignedUrl();
    HttpClientFactoryService factory = new HttpClientFactoryService(Lists.list());
    OkHttpClient http = factory.getClient(LOOPBACK);
    assertThat(http.x509TrustManager().getAcceptedIssuers()).isNotEmpty();
    HttpClient client = factory;

    Request request = new Request.Builder().url(url).header("Accept", "*/*").build();

    assertThatThrownBy(
            () -> {
              try (Response ignored = client.executeRequest(request)) {
                fail(
                    "Expected IOException when using safe client against self-signed certificate,"
                        + " but request completed");
              }
            })
        .isInstanceOf(SSLHandshakeException.class);
  }

  @Test
  @DisplayName("Use the unsafe client when every host is allowed")
  void anyRequestUseTheUnsafeClient() {
    HttpClientFactoryService factory = new HttpClientFactoryService(Lists.list("*"));
    OkHttpClient http = factory.getClient(LOOPBACK);
    assertThat(http.x509TrustManager().getAcceptedIssuers()).isEmpty();
    HttpClient client = factory;

    Request request =
        new Request.Builder().url(selfSignedUrl()).header("Accept", "*/*").build();
    assertConnectsToSelfSignedHost(
        client, request, "TLS to self-signed host with wildcard allow list");
  }

  @Test
  @DisplayName("A star allow list is logged at warn")
  void starAllowListIsLoggedAtWarn() {
    Logger logger = (Logger) LoggerFactory.getLogger(HttpClientFactoryService.class);
    ListAppender<ILoggingEvent> appender = new ListAppender<>();
    appender.start();
    logger.addAppender(appender);
    Level previous = logger.getLevel();
    logger.setLevel(Level.DEBUG);
    try {
      HttpClientFactoryService client = new HttpClientFactoryService(Lists.list("*"));
      assertThat(appender.list)
          .anyMatch(
              event ->
                  event.getLevel() == Level.WARN
                      && event.getFormattedMessage().contains("sitmun.client.unsafe-allowed-hosts")
                      && event.getFormattedMessage().contains("*"));
      appender.list.clear();
      client.getClient("upstream.example");
      assertThat(appender.list)
          .noneMatch(
              event ->
                  event.getLevel() == Level.WARN
                      && event.getFormattedMessage().contains("Using Unsafe Client"));
    } finally {
      logger.detachAppender(appender);
      logger.setLevel(previous);
    }
  }

  @Test
  @DisplayName("A mixed-case host still uses the unsafe client")
  void mixedCaseHostUsesTheUnsafeClient() {
    HttpClientFactoryService client = new HttpClientFactoryService(Lists.list("UpStream.Example"));
    OkHttpClient http = client.getClient("upstream.example");
    assertThat(http.x509TrustManager().getAcceptedIssuers()).isEmpty();
  }

  @Test
  @DisplayName("Use unsafe client when domain matches")
  void useUnsafeClientWhenDomainMatches() {
    HttpClientFactoryService factory = new HttpClientFactoryService(Lists.list(LOOPBACK));
    HttpClient client = factory;

    assertThat(factory.getClient(LOOPBACK).x509TrustManager().getAcceptedIssuers())
        .isEmpty();
    assertThat(factory.getClient("other.example").x509TrustManager().getAcceptedIssuers())
        .isNotEmpty();

    Request request =
        new Request.Builder().url(selfSignedUrl()).header("Accept", "*/*").build();
    assertConnectsToSelfSignedHost(
        client, request, "TLS to self-signed host with explicit host allow list");
  }

  private static void assertConnectsToSelfSignedHost(
      HttpClient client, Request request, String context) {
    assertThatCode(
            () -> {
              try (Response response = client.executeRequest(request)) {
                assertThat(response.isSuccessful()).as(context).isTrue();
              }
            })
        .as(context)
        .doesNotThrowAnyException();
  }
}
