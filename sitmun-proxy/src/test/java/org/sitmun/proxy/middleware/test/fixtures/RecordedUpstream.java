package org.sitmun.proxy.middleware.test.fixtures;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import okhttp3.mockwebserver.MockResponse;
import okio.Buffer;

/**
 * Upstream responses recorded on 2026-12-01 from the services these tests used to call live.
 *
 * <ul>
 *   <li>{@code diba-dte50.png}: DIBA DTE50 ArcGIS WMS GetMap for {@code wmsService}.
 *   <li>{@code ieca-gridp_250.json}: IECA GeoServer WFS GetFeature for {@code wfsService(false)},
 *       cut to its first feature; {@code totalFeatures} and {@code numberMatched} are as served.
 * </ul>
 */
public final class RecordedUpstream {

  public static final String WMS_PATH = "/arcgis/services/PUBLIC/DTE50/MapServer/WmsServer";
  public static final String WFS_PATH = "/geoserver-ieca/grid/wfs";

  private RecordedUpstream() {}

  public static MockResponse wmsGetMap() {
    return recorded("diba-dte50.png", "image/png");
  }

  public static MockResponse wfsGetFeature() {
    return recorded("ieca-gridp_250.json", "application/json;charset=UTF-8");
  }

  private static MockResponse recorded(String name, String contentType) {
    try (InputStream in = RecordedUpstream.class.getResourceAsStream("/upstream/" + name)) {
      if (in == null) {
        throw new IllegalStateException("Missing recording /upstream/" + name);
      }
      return new MockResponse()
          .setHeader("Content-Type", contentType)
          .setBody(new Buffer().readFrom(in));
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
  }
}
