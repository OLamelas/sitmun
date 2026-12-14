package org.sitmun.authorization.editing;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import javax.xml.namespace.QName;
import org.springframework.stereotype.Component;
import org.w3c.dom.Element;

/** Recent proxy-confirmed WFS transactions. A receipt is still subject to a fresh GetFeature read. */
@Component
public class WfsSaveReceipts {
  private static final String UNKNOWN_FEATURE = "*";
  private static final Set<String> WFS = Set.of("http://www.opengis.net/wfs", "http://www.opengis.net/wfs/2.0");
  private static final Set<String> IDS = Set.of("{http://www.opengis.net/ogc}FeatureId",
      "{http://www.opengis.net/fes/2.0}ResourceId");
  private final ConcurrentHashMap<WfsActions.Scope, Instant> saved = new ConcurrentHashMap<>();
  private final ConcurrentHashMap<WfsActions.Scope, Set<String>> pending = new ConcurrentHashMap<>();

  public record Transaction(String request, String responseBase64, String reservationId) {}

  public synchronized String reserve(String user, int app, int territory, int cartography, String request) {
    try {
      var ids = affectedIds(request);
      if (ids.isEmpty()) return null;
      return reserve(user, app, territory, cartography, ids);
    } catch (Exception unverifiable) {
      // An unidentifiable transaction cannot authorize a secondary write.
      return reserve(user, app, territory, cartography, Set.of(UNKNOWN_FEATURE));
    }
  }

  private String reserve(String user, int app, int territory, int cartography, Set<String> ids) {
    String reservationId = UUID.randomUUID().toString();
    for (String id : ids) {
      var scope = new WfsActions.Scope(user, app, territory, cartography, id);
      pending.computeIfAbsent(scope, ignored -> ConcurrentHashMap.newKeySet()).add(reservationId);
      saved.remove(scope);
    }
    return reservationId;
  }

  public synchronized void record(String user, int app, int territory, int cartography, Transaction transaction) {
    if (transaction.request() == null || transaction.responseBase64() == null
        || transaction.request().length() > 4_194_304 || transaction.responseBase64().length() > 1_400_000) return;
    try {
      var updated = affectedIds(transaction.request());
      var ids = confirmedIds(transaction.request(), Base64.getDecoder().decode(transaction.responseBase64()));
      Instant now = Instant.now();
      synchronized (saved) {
        saved.values().removeIf(now::isAfter);
        if (saved.size() + ids.size() > 2048) return;
        for (String id : ids) {
          var scope = new WfsActions.Scope(user, app, territory, cartography, id);
          if (!updated.contains(id)) {
            saved.put(scope, now.plusSeconds(1200));
          } else if (transaction.reservationId() != null) {
            var reservations = pending.get(scope);
            if (reservations != null && reservations.remove(transaction.reservationId())) {
              if (reservations.isEmpty()) {
                pending.remove(scope, reservations);
                if (!UNKNOWN_FEATURE.equals(id)) saved.put(scope, now.plusSeconds(1200));
              }
            }
          }
        }
      }
    } catch (Exception unverified) {
      // An unverifiable response never creates a receipt, and cannot change the original WFS result.
    }
  }

  boolean confirmed(WfsActions.Scope scope) {
    Instant expires = saved.get(scope);
    return expires != null && Instant.now().isBefore(expires);
  }

  synchronized boolean uncertain(WfsActions.Scope scope) {
    var reservations = pending.get(scope);
    var unknown = pending.get(new WfsActions.Scope(scope.username(), scope.app(), scope.territory(),
        scope.cartography(), UNKNOWN_FEATURE));
    return reservations != null && !reservations.isEmpty() || unknown != null && !unknown.isEmpty();
  }

  static Set<String> affectedIds(String request) throws Exception {
    var sent = WfsXml.read(request.getBytes(StandardCharsets.UTF_8));
    String namespace = sent.getNamespaceURI();
    if (namespace == null || !WFS.contains(namespace)
        || !WfsXml.name(sent).equals(new QName(namespace, "Transaction"))) return Set.of();
    var updates = new HashSet<String>();
    boolean unknownUpdate = false;
    for (Element operation : WfsXml.children(sent)) {
      if (!namespace.equals(operation.getNamespaceURI())) return Set.of();
      if ("Update".equals(operation.getLocalName())) {
        var id = updateId(operation);
        if (id == null) unknownUpdate = true;
        else updates.add(id);
      } else if (!Set.of("Insert", "Delete").contains(operation.getLocalName())) {
        return Set.of();
      }
    }
    if (unknownUpdate) updates.add(UNKNOWN_FEATURE);
    return Set.copyOf(updates);
  }

  static Set<String> confirmedIds(String request, byte[] response) throws Exception {
    var sent = WfsXml.read(request.getBytes(StandardCharsets.UTF_8));
    var received = WfsXml.read(response);
    String namespace = sent.getNamespaceURI();
    if (namespace == null || !WFS.contains(namespace) || !WfsXml.name(sent).equals(new QName(namespace, "Transaction"))
        || !WfsXml.name(received).equals(new QName(namespace, "TransactionResponse"))) return Set.of();
    var updates = new ArrayList<String>();
    boolean unknownUpdate = false;
    int updateCount = 0;
    int inserts = 0;
    int deletes = 0;
    for (Element operation : WfsXml.children(sent)) {
      if (!namespace.equals(operation.getNamespaceURI())) return Set.of();
      switch (operation.getLocalName()) {
        case "Insert" -> inserts += WfsXml.children(operation).size();
        case "Update" -> {
          updateCount++;
          var id = updateId(operation);
          if (id == null) unknownUpdate = true;
          else updates.add(id);
        }
        case "Delete" -> deletes++;
        default -> { return Set.of(); }
      }
    }
    var summary = children(received, namespace, "TransactionSummary");
    if (summary.size() != 1 || !count(summary.get(0), namespace, "totalInserted", inserts)
        || !count(summary.get(0), namespace, "totalUpdated", updateCount)
        || !count(summary.get(0), namespace, "totalDeleted", deletes)) return Set.of();
    var results = children(received, namespace, "InsertResults");
    if (results.size() > 1 || inserts > 0 && results.isEmpty()) return Set.of();
    var inserted = new ArrayList<String>();
    if (!results.isEmpty()) {
      for (Element result : children(results.get(0), namespace, "Feature")) {
        var nodes = WfsXml.children(result);
        String id = nodes.size() == 1 ? id(nodes.get(0)) : null;
        if (id == null) return Set.of();
        inserted.add(id);
      }
    }
    if (inserted.size() != inserts || inserts + updateCount > 100) return Set.of();
    var confirmed = new HashSet<>(updates);
    confirmed.addAll(inserted);
    if (confirmed.size() != updates.size() + inserts) return Set.of();
    if (unknownUpdate) confirmed.add(UNKNOWN_FEATURE);
    return Set.copyOf(confirmed);
  }

  private static String updateId(Element operation) {
    var filters = WfsXml.children(operation).stream().filter(e ->
        Set.of("{http://www.opengis.net/ogc}Filter", "{http://www.opengis.net/fes/2.0}Filter")
            .contains(WfsXml.name(e).toString())).toList();
    if (filters.size() != 1) return null;
    var selected = WfsXml.children(filters.get(0));
    return selected.size() == 1 ? id(selected.get(0)) : null;
  }

  private static String id(Element node) {
    if (!IDS.contains(WfsXml.name(node).toString()) || !WfsXml.children(node).isEmpty()) return null;
    var value = node.getAttribute("FeatureId".equals(node.getLocalName()) ? "fid" : "rid");
    return value.isBlank() || value.length() > 256 ? null : value;
  }

  private static boolean count(Element summary, String namespace, String name, int expected) {
    var found = children(summary, namespace, name);
    if (found.isEmpty()) return expected == 0;
    return found.size() == 1 && WfsXml.children(found.get(0)).isEmpty()
        && Integer.toString(expected).equals(found.get(0).getTextContent().trim());
  }

  private static List<Element> children(Element parent, String namespace, String name) {
    return WfsXml.children(parent).stream().filter(e -> WfsXml.name(e).equals(new QName(namespace, name))).toList();
  }
}
