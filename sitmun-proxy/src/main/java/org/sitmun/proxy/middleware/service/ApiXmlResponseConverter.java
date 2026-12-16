package org.sitmun.proxy.middleware.service;

import lombok.extern.slf4j.Slf4j;
import org.sitmun.proxy.contract.ApiResponseReader;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;

/**
 * Converts XML responses of API queries to JSON so the viewer can keep using the same
 * dot-notation paths for JSON and XML sources.
 *
 * <p>The XML tree follows Jackson's default mapping: the root element is omitted, attributes become
 * fields, repeated child elements become arrays and empty elements become empty strings.
 */
@Component
@Slf4j
public class ApiXmlResponseConverter {

  private final ObjectMapper jsonMapper;

  public ApiXmlResponseConverter(ObjectMapper jsonMapper) {
    this.jsonMapper = jsonMapper;
  }

  /** Returns true when the response starts with an XML document, ignoring a UTF-8 BOM. */
  public static boolean isXml(byte[] body) {
    return ApiResponseReader.isXml(body);
  }

  /** Converts an XML document to JSON bytes. Invalid or unsafe XML is rejected. */
  public byte[] toJson(byte[] body) {
    try {
      return jsonMapper.writeValueAsBytes(ApiResponseReader.read(body, jsonMapper));
    } catch (RuntimeException ex) {
      log.debug("API XML response could not be converted: {}", ex.getClass().getSimpleName());
      throw new InvalidApiXmlResponseException(ex);
    }
  }

  /** Signals an upstream XML document that cannot be safely converted. */
  public static class InvalidApiXmlResponseException extends RuntimeException {
    public InvalidApiXmlResponseException(Throwable cause) {
      super("Invalid API XML response", cause);
    }
  }
}
