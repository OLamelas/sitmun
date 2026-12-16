package org.sitmun.proxy.contract;

import javax.xml.stream.XMLInputFactory;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.dataformat.xml.XmlFactory;
import tools.jackson.dataformat.xml.XmlMapper;

/** Reads JSON and XML API responses into a common tree. */
public final class ApiResponseReader {
  private static final XmlMapper XML = xmlMapper();

  private ApiResponseReader() {}

  public static boolean isXml(byte[] body) {
    if (body == null || body.length == 0) return false;
    int offset = body.length >= 3 && (body[0] & 0xFF) == 0xEF
        && (body[1] & 0xFF) == 0xBB && (body[2] & 0xFF) == 0xBF ? 3 : 0;
    while (offset < body.length && Character.isWhitespace((char) (body[offset] & 0xFF))) offset++;
    return offset < body.length && body[offset] == '<';
  }

  public static JsonNode read(byte[] body, ObjectMapper json) {
    return isXml(body) ? XML.readTree(body) : json.readTree(body);
  }

  private static XmlMapper xmlMapper() {
    XMLInputFactory factory = XMLInputFactory.newFactory();
    factory.setProperty(XMLInputFactory.SUPPORT_DTD, false);
    factory.setProperty(XMLInputFactory.IS_SUPPORTING_EXTERNAL_ENTITIES, false);
    return XmlMapper.builder(XmlFactory.builder().xmlInputFactory(factory).build()).build();
  }
}
