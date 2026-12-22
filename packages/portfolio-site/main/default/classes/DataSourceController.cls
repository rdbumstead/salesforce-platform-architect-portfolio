/**
 * @description       : Serves the live data marker. getSources(names) takes Query_Definition__mdt
 *                      developer names and returns, for each active one, the plural label of
 *                      the visitor label of the definition (Visitor_Label__c, else the plural
 *                      label of the object it reads), the object API name and a live count of
 *                      the rows its filter matches, counted in the definition's own access mode.
 *                      The developer facing Description__c is never returned. Each source also
 *                      says whether its object is drawn by the data model diagram
 *                      (SchemaService.modelObjectNames), read once per request.
 *                      Unknown, inactive or unreadable names are skipped. At most MAX_NAMES
 *                      names are read per call. A definition whose filter takes bind values, or
 *                      whose filter the metadata read cut short, is returned with no count
 *                      rather than a wrong one. Field lists, filters and the object API name are
 *                      never returned. The text of a definition is metadata and never request
 *                      input, and a request supplies names only, which are matched against the
 *                      records and never added to a query. getObjectSources(objectNames) does
 *                      the same for sections that read through GraphQL and have no definition.
 *                      It serves only an object that an active definition reads, labels it with
 *                      the Visitor_Label__c of the first such definition by developer name that
 *                      has one, and counts it in user mode, which is what the GraphQL read
 *                      itself sees. For Skill__c and Project__c a reader who can read
 *                      Is_Verified__c counts only rows where it is true, because the site build
 *                      drops the rest. The guest cannot read that field and needs no filter,
 *                      since its sharing rules share only verified rows. Either way the count
 *                      matches the rows the site shows.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 10/28/2026
 * @Test Class        : [DataSourceControllerTest]
 **/
public with sharing class DataSourceController {
  /** The most names one call reads. Names past this are ignored. */
  public static final Integer MAX_NAMES = 12;
  private static final Integer TEXT_READ_LENGTH = 255;

  /**
   * Objects the site shows only when verified, lower case. The guest sharing rules share these
   * only where Is_Verified__c is true, and the build drops the rest (web/build/verified.mjs).
   */
  private static final Set<String> VERIFIED_ONLY = new Set<String>{
    'skill__c',
    'project__c'
  };

  /**
   * True when the count of this object should leave out unverified rows. That needs the reader
   * to read Is_Verified__c, because the count runs in user mode. A reader without it, such as
   * the guest, already reads only verified rows through sharing.
   */
  private static Boolean filtersOnVerified(String objectName) {
    if (!VERIFIED_ONLY.contains(objectName.toLowerCase())) {
      return false;
    }
    Schema.SObjectField field = Schema.describeSObjects(
        new List<String>{ objectName },
        SObjectDescribeOptions.DEFERRED
      )[0]
      .fields.getMap()
      .get('is_verified__c');
    return field != null && field.getDescribe().isAccessible();
  }

  @TestVisible
  private static Map<String, Query_Definition__mdt> overrides = new Map<String, Query_Definition__mdt>();

  /** One source of a section: what it is, in plain words, and how many rows are live. */
  public class DataSource {
    @AuraEnabled
    public String name;
    @AuraEnabled
    public String label;
    @AuraEnabled
    public String objectName;
    @AuraEnabled
    public Boolean inModel;
    @AuraEnabled
    public Boolean hasCount;
    @AuraEnabled
    public Integer count;
  }

  /**
   * @description The plain facts about each named definition, in the order asked.
   * @param names Query_Definition__mdt DeveloperNames.
   * @return List<DataSource> One entry per usable name. Empty when none is usable.
   */
  @AuraEnabled(cacheable=true)
  public static List<DataSource> getSources(List<String> names) {
    List<DataSource> result = new List<DataSource>();
    if (names == null) {
      return result;
    }
    Set<String> seen = new Set<String>();
    Integer read = 0;
    for (String raw : names) {
      if (String.isBlank(raw)) {
        continue;
      }
      String name = raw.trim();
      if (!seen.add(name)) {
        continue;
      }
      read++;
      if (read > MAX_NAMES) {
        break;
      }
      DataSource source = sourceOf(name);
      if (source != null) {
        result.add(source);
      }
    }
    return markModel(result);
  }

  /**
   * @description Plain facts about objects a section reads without a definition. Only an
   *              object that an active definition reads is served, so a request can never
   *              reach another object. The count runs in user mode.
   * @param objectNames Object API names.
   * @return List<DataSource> One entry per served object, with name set to the API name
   *         the caller asked for.
   */
  @AuraEnabled(cacheable=true)
  public static List<DataSource> getObjectSources(List<String> objectNames) {
    List<DataSource> result = new List<DataSource>();
    if (objectNames == null) {
      return result;
    }
    Map<String, String> served = servedObjects();
    Set<String> seen = new Set<String>();
    Integer read = 0;
    for (String raw : objectNames) {
      if (String.isBlank(raw)) {
        continue;
      }
      String name = raw.trim();
      if (!seen.add(name.toLowerCase())) {
        continue;
      }
      read++;
      if (read > MAX_NAMES) {
        break;
      }
      if (!served.containsKey(name.toLowerCase())) {
        continue;
      }
      String label = labelOf(served.get(name.toLowerCase()), name);
      if (label == null) {
        continue;
      }
      DataSource source = new DataSource();
      source.name = name;
      source.label = label;
      source.objectName = name;
      source.hasCount = false;
      try {
        // name is one of the served objects above, never free request text.
        String countQuery = 'SELECT COUNT() FROM ' + name;
        if (filtersOnVerified(name)) {
          countQuery += ' WHERE Is_Verified__c = TRUE';
        }
        source.count = Database.countQueryWithBinds(
          countQuery,
          new Map<String, Object>(),
          AccessLevel.USER_MODE
        );
        source.hasCount = true;
      } catch (Exception e) {
        source.count = null;
      }
      result.add(source);
    }
    return markModel(result);
  }

  /** Sets inModel on each source, with one read of the model's object names. */
  private static List<DataSource> markModel(List<DataSource> sources) {
    if (sources.isEmpty()) {
      return sources;
    }
    Set<String> drawn = new Set<String>();
    for (String modelName : SchemaService.modelObjectNames()) {
      drawn.add(modelName.toLowerCase());
    }
    for (DataSource source : sources) {
      source.inModel =
        String.isNotBlank(source.objectName) &&
        drawn.contains(source.objectName.trim().toLowerCase());
    }
    return sources;
  }

  /**
   * The lower case API name of every object an active definition reads, each with the
   * Visitor_Label__c of the first such definition by developer name that has one, or null.
   */
  private static Map<String, String> servedObjects() {
    Map<String, Query_Definition__mdt> all = new Map<String, Query_Definition__mdt>(
      Query_Definition__mdt.getAll()
    );
    all.putAll(overrides);
    List<String> keys = new List<String>(all.keySet());
    keys.sort();
    Map<String, String> names = new Map<String, String>();
    for (String key : keys) {
      Query_Definition__mdt record = all.get(key);
      if (record.Active__c == true && String.isNotBlank(record.Object__c)) {
        String objectKey = record.Object__c.trim().toLowerCase();
        if (!names.containsKey(objectKey) || names.get(objectKey) == null) {
          names.put(objectKey, blankToNull(record.Visitor_Label__c));
        }
      }
    }
    return names;
  }

  private static String blankToNull(String text) {
    return String.isBlank(text) ? null : text.trim();
  }

  /** The visitor label when there is one, else the plural label of the object. */
  private static String labelOf(String visitorLabel, String objectName) {
    return String.isNotBlank(visitorLabel)
      ? visitorLabel
      : pluralLabelOf(objectName);
  }

  private static DataSource sourceOf(String name) {
    Query_Definition__mdt record = recordOf(name);
    if (record == null || record.Active__c != true) {
      return null;
    }
    String label = labelOf(
      blankToNull(record.Visitor_Label__c),
      record.Object__c
    );
    if (label == null) {
      return null;
    }
    DataSource source = new DataSource();
    source.name = name;
    source.label = label;
    source.objectName = record.Object__c;
    source.hasCount = false;
    if (isCountable(record)) {
      try {
        String countQuery =
          'SELECT COUNT() FROM ' +
          record.Object__c +
          whereOf(record);
        AccessLevel level = accessLevelOf(record.Access_Mode__c);
        source.count = level == AccessLevel.SYSTEM_MODE
          ? new CountSelector().countOf(countQuery)
          : Database.countQueryWithBinds(
              countQuery,
              new Map<String, Object>(),
              level
            );
        source.hasCount = true;
      } catch (Exception e) {
        source.count = null;
      }
    }
    return source;
  }

  /** A filter with a bind, or one cut at 255 characters, cannot be counted truthfully. */
  private static Boolean isCountable(Query_Definition__mdt record) {
    if (String.isBlank(record.Filter__c)) {
      return true;
    }
    return !record.Filter__c.contains(':') &&
      record.Filter__c.length() < TEXT_READ_LENGTH;
  }

  private static String whereOf(Query_Definition__mdt record) {
    return String.isBlank(record.Filter__c) ? '' : ' WHERE ' + record.Filter__c;
  }

  private static AccessLevel accessLevelOf(String mode) {
    return String.isNotBlank(mode) && mode.trim().toUpperCase() == 'SYSTEM_MODE'
      ? AccessLevel.SYSTEM_MODE
      : AccessLevel.USER_MODE;
  }

  private static String pluralLabelOf(String objectName) {
    if (String.isBlank(objectName)) {
      return null;
    }
    try {
      return Schema.describeSObjects(
          new List<String>{ objectName },
          SObjectDescribeOptions.DEFERRED
        )[0]
        .getLabelPlural();
    } catch (Exception e) {
      return null;
    }
  }

  private static Query_Definition__mdt recordOf(String name) {
    if (overrides.containsKey(name)) {
      return overrides.get(name);
    }
    return Query_Definition__mdt.getAll().get(name);
  }

  /**
   * @description Counts a system mode definition without sharing, because system mode skips
   *              object and field permission checks but record sharing still follows the
   *              class's sharing keyword, and the site guest can see none of these rows.
   *              The query text comes from an active Query_Definition__mdt record, never from
   *              the request, and only the number leaves this class.
   */
  private without sharing class CountSelector {
    private Integer countOf(String countQuery) {
      return Database.countQueryWithBinds(
        countQuery,
        new Map<String, Object>(),
        AccessLevel.SYSTEM_MODE
      );
    }
  }
}
