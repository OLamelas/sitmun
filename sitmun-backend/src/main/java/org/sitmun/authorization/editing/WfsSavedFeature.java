package org.sitmun.authorization.editing;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.locationtech.proj4j.CRSFactory;
import org.locationtech.proj4j.CoordinateTransformFactory;
import org.locationtech.proj4j.ProjCoordinate;
import org.sitmun.authorization.editing.WfsFieldQueries.Input;
import org.sitmun.domain.cartography.Cartography;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** Only server-owned GetFeature results can supply parameters to a batch action. */
record WfsSavedFeature(JsonNode feature, WfsAttributeSchema schema) {
  static WfsSavedFeature read(WfsMetadataResolver reader, ObjectMapper json, Cartography layer,
      WfsEditingPolicy.Destination destination, WfsAttributeSchema schema, String id) throws Exception {
    if (id == null || id.length() > 256 || !id.matches("[\\p{L}\\p{N}_.:-]+")) {
      throw new IllegalArgumentException("Unsupported feature identifier");
    }
    var service = layer.getService();
    var collection = json.readTree(reader.featureJson(destination, service.getUser(), service.getPassword(),
        layer.getLayers().get(0), id));
    var features = collection.path("features");
    if (!"FeatureCollection".equals(collection.path("type").asText()) || !features.isArray() || features.size() != 1
        || !id.equals(features.get(0).path("id").asText()) || !features.get(0).path("id").isString()
        || !"Feature".equals(features.get(0).path("type").asText()) || !features.get(0).path("properties").isObject()) {
      throw new IllegalArgumentException("The saved WFS feature could not be identified");
    }
    var crs = collection.get("crs");
    if (crs != null && !crs.isNull() && !crs.path("properties").path("name").asText()
        .matches("(?i)(EPSG:4326|urn:ogc:def:crs:EPSG:[^:]*:4326|urn:ogc:def:crs:OGC:[^:]*:CRS84)")) {
      throw new IllegalArgumentException("Unexpected CRS in the saved feature");
    }
    return new WfsSavedFeature(features.get(0), schema);
  }

  Map<String, String> inputs(List<Input> mappings) {
    var values = new LinkedHashMap<String, String>();
    for (Input input : mappings) {
      values.put(input.parameter(), input.fromField() != null ? attribute(input.fromField()) : coordinate(input));
    }
    return values;
  }

  private String attribute(String identity) {
    String name = identity.substring(identity.indexOf('}') + 1);
    if (schema.attributes().stream().filter(field -> field.name().equals(name)).count() != 1) {
      throw new IllegalArgumentException("Ambiguous feature property");
    }
    return WfsActionSourceReader.scalar(feature.path("properties").get(name));
  }

  private String coordinate(Input input) {
    var geometry = feature.path("geometry");
    var coordinates = geometry.path("coordinates");
    if (!"Point".equals(geometry.path("type").asText()) || !coordinates.isArray() || coordinates.size() < 2
        || !coordinates.get(0).isNumber() || !coordinates.get(1).isNumber()) {
      throw new IllegalArgumentException("A verified point is required");
    }
    double lon = coordinates.get(0).asDouble();
    double lat = coordinates.get(1).asDouble();
    if (!Double.isFinite(lon) || !Double.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) {
      throw new IllegalArgumentException("Invalid geographic point");
    }
    CRSFactory crs = new CRSFactory();
    var transform = new CoordinateTransformFactory().createTransform(crs.createFromName("EPSG:4326"), crs.createFromName(input.crs()));
    ProjCoordinate result = transform.transform(new ProjCoordinate(lon, lat), new ProjCoordinate());
    if (!Double.isFinite(result.x) || !Double.isFinite(result.y)) throw new IllegalArgumentException("Invalid transformed point");
    return switch (input.coordinate()) {
      case "x" -> Double.toString(result.x);
      case "y" -> Double.toString(result.y);
      case "crs" -> input.crs();
      default -> throw new IllegalArgumentException("Unknown point input");
    };
  }
}
