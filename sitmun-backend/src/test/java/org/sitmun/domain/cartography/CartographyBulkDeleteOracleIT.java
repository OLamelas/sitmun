package org.sitmun.domain.cartography;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.sitmun.domain.cartography.style.CartographyStyle;
import org.sitmun.domain.cartography.style.CartographyStyleRepository;
import org.sitmun.domain.service.Service;
import org.sitmun.domain.service.ServiceRepository;
import org.sitmun.test.EnabledOnOracleSince11;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;

/**
 * The admin list deletes the selected layers with one request each, all at once (#358). Each
 * request is its own transaction, and deleting a cartography cascades a batched delete of its
 * styles.
 */
@SpringBootTest
@AutoConfigureMockMvc
@EnabledOnOracleSince11
@TestPropertySource(properties = "spring.datasource.hikari.maximum-pool-size=12")
@DisplayName("Concurrent cartography and style deletes on Oracle")
class CartographyBulkDeleteOracleIT {

  private static final int PARALLEL = 8;
  private static final int ROUNDS = 5;

  @Autowired private MockMvc mvc;
  @Autowired private ServiceRepository serviceRepository;
  @Autowired private CartographyRepository cartographyRepository;
  @Autowired private CartographyStyleRepository cartographyStyleRepository;

  private ExecutorService pool;
  private Service service;

  @BeforeEach
  void setUp() {
    pool = Executors.newFixedThreadPool(PARALLEL);
    service =
        serviceRepository.save(
            Service.builder()
                .name("bulk-delete-" + suffix())
                .serviceURL("http://localhost/api/services/probe")
                .type("WMS")
                .blocked(false)
                .build());
  }

  @AfterEach
  void tearDown() {
    pool.shutdownNow();
    serviceRepository.deleteById(service.getId());
  }

  @Test
  @DisplayName("deleting several styles of one cartography at once returns 204 for each")
  void concurrentStyleDeletesSucceed() throws Exception {
    Cartography cartography = saveCartography();
    try {
      for (int round = 0; round < ROUNDS; round++) {
        List<String> uris = new ArrayList<>();
        for (int i = 0; i < PARALLEL; i++) {
          uris.add("/api/cartography-styles/" + saveStyle(cartography).getId());
        }
        assertThat(deleteAtOnce(uris)).as("round %d", round).containsOnly(204);
      }
    } finally {
      cartographyRepository.deleteById(cartography.getId());
    }
  }

  @Test
  @DisplayName("deleting several cartographies with styles at once returns 204 for each")
  void concurrentCartographyDeletesSucceed() throws Exception {
    for (int round = 0; round < ROUNDS; round++) {
      List<String> uris = new ArrayList<>();
      for (int i = 0; i < PARALLEL; i++) {
        Cartography cartography = saveCartography();
        for (int s = 0; s < 4; s++) {
          saveStyle(cartography);
        }
        uris.add("/api/cartographies/" + cartography.getId());
      }
      assertThat(deleteAtOnce(uris)).as("round %d", round).containsOnly(204);
    }
  }

  private List<Integer> deleteAtOnce(List<String> uris) throws Exception {
    CountDownLatch start = new CountDownLatch(1);
    List<Future<Integer>> results = new ArrayList<>();
    for (String uri : uris) {
      results.add(
          pool.submit(
              () -> {
                start.await(20, TimeUnit.SECONDS);
                return mvc.perform(delete(uri).with(user("admin").roles("ADMIN")))
                    .andReturn()
                    .getResponse()
                    .getStatus();
              }));
    }
    start.countDown();
    List<Integer> statuses = new ArrayList<>();
    for (Future<Integer> result : results) {
      statuses.add(result.get(60, TimeUnit.SECONDS));
    }
    return statuses;
  }

  private Cartography saveCartography() {
    return cartographyRepository.save(
        Cartography.builder()
            .type("I")
            .name("bulk-delete-" + suffix())
            .layers(List.of("Layer1"))
            .queryableFeatureAvailable(false)
            .queryableFeatureEnabled(false)
            .service(service)
            .availabilities(Collections.emptySet())
            .blocked(false)
            .build());
  }

  private CartographyStyle saveStyle(Cartography cartography) {
    return cartographyStyleRepository.save(
        CartographyStyle.builder()
            .name("bulk-delete-" + suffix())
            .cartography(cartography)
            .defaultStyle(false)
            .build());
  }

  private static String suffix() {
    return UUID.randomUUID().toString().substring(0, 8);
  }
}
