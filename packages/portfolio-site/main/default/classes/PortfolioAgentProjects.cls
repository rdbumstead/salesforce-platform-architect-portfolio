/**
 * @description       : Agent action "Get Portfolio Projects" for the Portfolio Guide Agent.
 *                      Returns the featured projects and the home page case studies, each with
 *                      its name, whether it is my own project or client work, what I did on it
 *                      and the call I made, the problem, the solution, the business value, its
 *                      headline metric, status, year, page and source code, as JSON the agent
 *                      reads. My part, my decision and the business value come as ready made
 *                      lines the agent pastes as they are. The headline metric is
 *                      the line the site's project card shows, read through
 *                      ProjectCardController.HeadlineReader, so a computed number is current
 *                      and a label never reaches the agent with an unfilled token. A project
 *                      whose card would show no headline has none here. An optional keyword
 *                      phrase keeps the projects whose text holds one of its words, and returns
 *                      all of them when none does. Who made each project comes back for every
 *                      project whatever the keyword was, because an agent that had read only
 *                      one of them made up my words for another. Reads only through QueryDefinitions (record
 *                      PortfolioAgentProjects_Projects, shipped equal to the code default).
 *                      Read only. The client line is read only to tell my own project from
 *                      client work and is never returned, so no client reaches the agent. A
 *                      blank client line reads as not stated, which claims neither. The area is the plain name
 *                      of the pillar, with no letter, and GlassOps reads as a product because it
 *                      has its own section on the site. Email and phone shapes are removed from
 *                      every text, and only an https address is passed on.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 10/26/2026
 * @Test Class        : [PortfolioAgentProjectsTest]
 **/
public with sharing class PortfolioAgentProjects implements QueryDefinitions.Provider {
  private static final String PROJECTS_QUERY = 'PortfolioAgentProjects_Projects';
  /** Projects returned at most. */
  public static final Integer MAX_PROJECTS = 6;
  /** Projects read at most before the keyword is applied. */
  public static final Integer CANDIDATES = 50;
  /** Work I did for myself. */
  public static final String OWN_PROJECT = 'Ryan\'s own project';
  /** Work I did for a client. */
  public static final String CLIENT_WORK = 'Client work';
  /** The record has no client line, which proves neither. */
  public static final String NOT_STATED = 'Not stated in the records';
  /** The area of a product, which has its own section on the site and sits in no pillar. */
  public static final String PRODUCT_AREA = 'A product Ryan builds, with its own section on the site. It is not in a pillar.';
  /** The label the product's record still carries. */
  private static final String PRODUCT_LABEL = 'Pillar F:';
  /** What the label formula reads for a project with no pillar. */
  private static final String NO_PILLAR = 'Unassigned';
  // The same rule the site's case study cards use to mark my own project.
  private static final Pattern OWN_WORK = Pattern.compile(
    '(?i).*(personal project|open source).*'
  );

  /**
   * @description What the agent passes in.
   */
  public class Request {
    @InvocableVariable(
      label='Keyword'
      description='Optional. Words from the question, such as integration or nonprofit, to pick the projects that mention them.'
      required=false
    )
    public String keyword;
  }

  /**
   * @description What the agent gets back.
   */
  public class Response {
    @InvocableVariable(
      label='Projects (JSON)'
      description='projects holds the projects that fit the keyword, with name, own project or client work, who made it, the decision, problem, solution, business value, headline metric, status, year, page address and source code address. whoMadeEachProject holds the name, own project or client work and who made it line of every project, whatever the keyword was.'
    )
    public String projectsJson;
  }

  /**
   * @description One project as the agent reads it.
   */
  public class ProjectView {
    public String name;
    public String area;
    /** OWN_PROJECT, CLIENT_WORK or NOT_STATED. */
    public String workType;
    /** Who made it and what I did, as a display line that quotes the record, or null. */
    public String whoMadeItLine;
    /** The call I made, as a display line that quotes the record, or null. */
    public String decisionLine;
    public String problem;
    public String solution;
    public String businessValue;
    /** The business value as a display line, exactly as the record says it, or null. */
    public String businessValueLine;
    public String headlineMetric;
    public String status;
    public String year;
    /** The page on my site that tells the story. */
    public String pageUrl;
    public String sourceCodeUrl;
    /** The record's own words a keyword is matched against. Transient, so never in the JSON. */
    private transient String searchText;
  }

  /**
   * @description Who made one project, kept short because it is returned for all of them.
   */
  public class MakerView {
    public String name;
    public String workType;
    public String whoMadeItLine;
  }

  /**
   * @description The whole answer for one request.
   */
  public class ProjectsView {
    public List<ProjectView> projects;
    /** Every project, not only the ones that fit the keyword. */
    public List<MakerView> whoMadeEachProject;
  }

  /**
   * @description Returns the projects once per request.
   * @param requests One request per agent call.
   * @return List<Response> One response per request, in order.
   */
  @InvocableMethod(
    label='Get Portfolio Projects'
    description='Returns Ryan Bumstead\'s featured projects and case studies with who made each one, whether it is his own project or client work, the decision, the problem, the solution, the business value and the page address. Read only.'
    category='Portfolio'
  )
  public static List<Response> getProjects(List<Request> requests) {
    List<Response> responses = new List<Response>();
    List<Request> safeRequests = requests ?? new List<Request>();
    if (safeRequests.isEmpty()) {
      return responses;
    }
    List<ProjectView> all = new List<ProjectView>();
    ProjectCardController.HeadlineReader headlines = new ProjectCardController.HeadlineReader();
    for (
      Project__c project : (List<Project__c>) QueryDefinitions.run(
        PROJECTS_QUERY,
        new Map<String, Object>(),
        projectsDefault()
      )
    ) {
      all.add(toView(project, headlines));
    }
    List<MakerView> makers = toMakers(all);
    for (Request request : safeRequests) {
      ProjectsView view = new ProjectsView();
      view.projects = pickProjects(all, request?.keyword);
      view.whoMadeEachProject = makers;
      Response response = new Response();
      response.projectsJson = JSON.serialize(view, true);
      responses.add(response);
    }
    return responses;
  }

  /**
   * @description Up to MAX_PROJECTS projects that match the keyword, or the first ones when
   *              none matches.
   * @param all Every project in read order.
   * @param keyword Words to look for, or blank.
   * @return List<ProjectView> The projects.
   */
  @TestVisible
  private static List<ProjectView> pickProjects(
    List<ProjectView> all,
    String keyword
  ) {
    List<ProjectView> matched = new List<ProjectView>();
    for (ProjectView view : all) {
      if (PortfolioAgentText.matches(view.searchText, keyword)) {
        matched.add(view);
      }
    }
    List<ProjectView> source = matched.isEmpty() ? all : matched;
    List<ProjectView> picked = new List<ProjectView>();
    for (ProjectView view : source) {
      if (picked.size() >= MAX_PROJECTS) {
        break;
      }
      picked.add(view);
    }
    return picked;
  }

  private static List<MakerView> toMakers(List<ProjectView> all) {
    List<MakerView> makers = new List<MakerView>();
    for (ProjectView project : all) {
      if (makers.size() < MAX_PROJECTS) {
        MakerView maker = new MakerView();
        maker.name = project.name;
        maker.workType = project.workType;
        maker.whoMadeItLine = project.whoMadeItLine;
        makers.add(maker);
      }
    }
    return makers;
  }

  // The ready made lines are left out, because they name me and would match any question.
  private static String searchTextOf(Project__c project) {
    return String.join(
      new List<String>{
        project.Name ?? '',
        project.Pillar_Label__c ?? '',
        project.My_Part__c ?? '',
        project.Decision_Line__c ?? '',
        project.Challenge__c ?? '',
        project.Solution__c ?? '',
        project.Business_Value__c ?? ''
      },
      ' '
    );
  }

  private static ProjectView toView(
    Project__c project,
    ProjectCardController.HeadlineReader headlines
  ) {
    ProjectView view = new ProjectView();
    view.searchText = searchTextOf(project);
    view.name = PortfolioAgentText.clean(project.Name);
    view.area = areaOf(project.Pillar_Label__c);
    view.workType = workTypeOf(project.Client_Line__c);
    view.whoMadeItLine = whoMadeItLineOf(
      view.name,
      view.workType,
      PortfolioAgentText.clean(project.My_Part__c)
    );
    String decision = PortfolioAgentText.clean(project.Decision_Line__c);
    view.decisionLine = decision == null
      ? null
      : 'The decision, in Ryan\'s words: "' + decision + '"';
    view.problem = PortfolioAgentText.clean(project.Challenge__c);
    view.solution = PortfolioAgentText.clean(project.Solution__c);
    view.businessValue = PortfolioAgentText.clean(project.Business_Value__c);
    view.businessValueLine = view.businessValue == null
      ? null
      : 'Business value: ' + view.businessValue;
    // The same line the project card shows, so no token and no stale count reaches the agent.
    view.headlineMetric = PortfolioAgentText.clean(headlines.lineFor(project));
    view.status = PortfolioAgentText.clean(project.Status__c);
    String year = PortfolioAgentText.clean(project.Year_Completed__c);
    // The formula reads a missing completion date as 0.
    view.year = year == '0' ? null : year;
    view.pageUrl = PortfolioAgentText.httpsLink(project.Live_URL__c);
    view.sourceCodeUrl = PortfolioAgentText.httpsLink(
      project.Repository_URL__c
    );
    return view;
  }

  /**
   * @description The pillar's plain name with no letter, or PRODUCT_AREA for a product.
   * @param pillarLabel The record's pillar label, such as "Pillar A: Business Architecture".
   * @return String The area, or null when the record has none.
   */
  private static String areaOf(String pillarLabel) {
    String label = PortfolioAgentText.clean(pillarLabel);
    if (label == null || label.equalsIgnoreCase(NO_PILLAR)) {
      return null;
    }
    return label.startsWithIgnoreCase(PRODUCT_LABEL)
      ? PRODUCT_AREA
      : label.replaceFirst('(?i)^pillar [a-z]:\\s*', '');
  }

  /**
   * @description Own project or client work. The client line itself is never returned.
   * @param clientLine The record's client line, which may be blank.
   * @return String OWN_PROJECT, CLIENT_WORK, or NOT_STATED for a blank line.
   */
  private static String workTypeOf(String clientLine) {
    if (String.isBlank(clientLine)) {
      return NOT_STATED;
    }
    return OWN_WORK.matcher(clientLine.normalizeSpace()).matches()
      ? OWN_PROJECT
      : CLIENT_WORK;
  }

  /**
   * @description Says who made the project, then quotes the record. Only my own project is
   *              said to be created by me.
   * @param name The project's name.
   * @param workType OWN_PROJECT, CLIENT_WORK or NOT_STATED.
   * @param part What I did, in my words, or null.
   * @return String The line, or null when there is nothing to say.
   */
  private static String whoMadeItLineOf(
    String name,
    String workType,
    String part
  ) {
    String quoted = part == null ? null : '"' + part + '"';
    if (workType == OWN_PROJECT) {
      String created = 'Ryan created ' + name + '.';
      return quoted == null ? created : created + ' In his words: ' + quoted;
    }
    if (quoted == null) {
      return null;
    }
    return workType == CLIENT_WORK
      ? 'This was client work. Ryan\'s part, in his words: ' + quoted
      : 'Ryan\'s part, in his words: ' + quoted;
  }

  /**
   * @description The code defaults this class owns, for QueryDefinitions.validateAll().
   * @return Map<String, QueryDefinitions.QueryDefault> The defaults by record name.
   */
  public Map<String, QueryDefinitions.QueryDefault> queryDefaults() {
    return new Map<String, QueryDefinitions.QueryDefault>{
      PROJECTS_QUERY => projectsDefault()
    };
  }

  @TestVisible
  private static QueryDefinitions.QueryDefault projectsDefault() {
    return new QueryDefinitions.QueryDefault(
        'Project__c',
        'Name, Pillar_Label__c, Challenge__c, Solution__c, Business_Value__c, Headline_Metric__c, Headline_Metric_Label__c, Headline_Metric_Source__c, Status__c, Year_Completed__c, Client_Line__c, My_Part__c, Decision_Line__c, Live_URL__c, Repository_URL__c'
      )
      .filter(
        'Is_Verified__c = TRUE AND (Is_Featured__c = TRUE OR Home_Sort__c != NULL)'
      )
      .orderBy(
        'Home_Sort__c ASC NULLS LAST, Sort_Order__c ASC NULLS LAST, Name ASC'
      )
      .rowLimit(CANDIDATES)
      .mode(QueryDefinitions.Mode.SYSTEM_MODE);
  }
}
