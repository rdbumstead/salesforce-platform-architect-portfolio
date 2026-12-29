/**
 * @description       : Pure helpers for resumeBuilder. They turn the ResumeController.getResume
 *                      payload into one view model. The preview renders that model, the ATS text
 *                      export reads it as typed lines (buildLines), and the PDF writer (writePdf)
 *                      draws it through c/documentPdf's block writer with the sizes, spacing,
 *                      colours and section order in resumeLayout.js, which the preview reads too.
 *                      So the preview and the PDF carry the same sections, employers and
 *                      certification groups. After the header and Summary come Certifications, so
 *                      the credentials sit on page one, then Experience, Selected projects,
 *                      Skills and Education. A project is its linked heading with its bullets
 *                      under it, the same on every focus.
 *                      The line under the name is the focus's Headline variant, or the contact
 *                      title when there is none. Experience groups roles by employer name (the read
 *                      carries no employer Id). An employer with several roles is a heading with
 *                      its overall span and each title under it, newest first, with its own dates
 *                      and highlights. The page, the PDF and the text page name that employer once
 *                      (headingText) and leave the employer line off the roles under it, unless a
 *                      role's own label differs (showEmployer). An employer with one role reads as
 *                      one "Title, Employer" block. Certifications on the page and the PDF are one flat list per
 *                      issuer, newest first, as one line per issuer: the issuer label, then the
 *                      short names with their years, comma separated. The ATS text does not stack:
 *                      one line per role with the employer repeated ("Title | Employer | dates")
 *                      and certifications by their full names. A role that ended before 2018,
 *                      and a part time role that has ended, folds into one "Earlier roles"
 *                      line at the end of Experience, whatever its employer and whether it has
 *                      highlights. Every other role prints, so the two roles at one employer
 *                      sit together on the page. A
 *                      role with no highlights for the persona prints its title, dates and
 *                      employer only. A current role with no highlights is named in
 *                      bareCurrentRoles. Skills print every category on one line each, with
 *                      as many skills as the line holds (RESUME_LAYOUT.skills), the same in
 *                      the preview, the PDF and the ATS text, so each focus fits on two pages.
 *                      The header links open with my public email address, then a phone number
 *                      when one was typed on the page for this copy (options.phone), then my
 *                      profile links. The Contact link leaves a copy that carries a phone
 *                      number, so the links stay on one line.
 *                      The download is tagged for PDF/UA through the writer's tagged option.
 *                      Roles are ordered newest first the way the home timeline orders them:
 *                      latest end year (a current role last in time, so first on the page),
 *                      then latest start year, then full time before part time, then the exact
 *                      end date and the exact start date. So a part time role that started a
 *                      few months after a full time one in the same years sits under it, not
 *                      above it, on the page, in the PDF and in the ATS text. The part time
 *                      flag is isPartTime on each role from getResume, false when missing.
 *                      A part time role's line and ATS line add "(part time)" after the
 *                      employer, unless the employer name or the role title already says part
 *                      time.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 10/21/2026
 **/
import { EMAIL_ADDRESS, CONTACT_PATH, headerLinks } from "c/profileLinks";
import { createPdfWriter, fileNamePart, wrapText } from "c/documentPdf";
import { RESUME_LAYOUT } from "./resumeLayout";

// The document language written to every PDF, the same as the site's html lang.
const PDF_LANGUAGE = "en";

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec"
];

/**
 * Formats an Apex Date ("YYYY-MM-DD") as "Mon YYYY" without going through the
 * browser time zone, which can move a first-of-month date into the previous month.
 */
export function formatMonthYear(value) {
  if (!value) {
    return "";
  }
  const match = /^(\d{4})-(\d{2})/.exec(String(value));
  if (!match) {
    return String(value);
  }
  const monthIndex = Number(match[2]) - 1;
  const month = MONTHS[monthIndex];
  return month ? `${month} ${match[1]}` : match[1];
}

export function formatDateRange(role) {
  const start = formatMonthYear(role.startDate);
  const end =
    role.isCurrent || !role.endDate ? "Present" : formatMonthYear(role.endDate);
  return start ? `${start} - ${end}` : end;
}

function yearOf(value) {
  const match = /^(\d{4})/.exec(value ? String(value) : "");
  return match ? match[1] : "";
}

/**
 * The years of an earlier role: "2017 to 2021", or one year when it starts and ends in the
 * same year or only one end is known.
 */
export function formatYearRange(role) {
  const start = yearOf(role.startDate);
  const end = yearOf(role.endDate);
  if (start && end && start !== end) {
    return `${start} to ${end}`;
  }
  return start || end;
}

function clean(value) {
  return value === null || value === undefined ? "" : String(value).trim();
}

function credentialLine(credential) {
  return [
    clean(credential.name),
    clean(credential.detail),
    clean(credential.issuer),
    formatMonthYear(credential.dateValue)
  ]
    .filter((part) => part)
    .join(", ");
}

const HTTP_URL = /^https?:\/\//i;

/** The most characters a phone number may have, so the header links stay on one line. */
export const PHONE_MAX = 20;
const PHONE_MIN_DIGITS = 7;

/**
 * A typed phone number ready to print: digits, spaces and + ( ) . - only, on one line. Empty
 * when it holds fewer than seven digits, so a half typed number never prints.
 * @param {string} value what was typed
 * @returns {string} the number, or an empty string
 */
export function phoneText(value) {
  const text = clean(value)
    .replace(/[^\d+().\-\s]/g, "")
    .replace(/\s+/g, " ")
    .slice(0, PHONE_MAX)
    .trim();
  return text.replace(/\D/g, "").length >= PHONE_MIN_DIGITS ? text : "";
}

/** True when both addresses are pages of one site. An address that cannot be read is not. */
function sameSite(url, siteUrl) {
  try {
    return new URL(url).origin === new URL(siteUrl).origin;
  } catch {
    return false;
  }
}

/** The header links that go to my own site, by their label in c/profileLinks. */
const OWN_PAGES = ["Portfolio", "Contact"];

/**
 * The links under my title: the email address, the phone number when this copy has one, then
 * the profile links. atsText is the link's line in the plain text. A link to another site opens
 * in a new tab. An email, a phone number or a page of my own site opens in place.
 */
function contactRow(header, typedPhone) {
  const email = EMAIL_ADDRESS.toLowerCase();
  const phone = phoneText(typedPhone);
  const row = [
    { label: email, url: `mailto:${email}`, atsText: `Email: ${email}` }
  ];
  if (phone) {
    row.push({
      label: phone,
      url: `tel:${phone.replace(/[^\d+]/g, "")}`,
      atsText: `Phone: ${phone}`
    });
  }
  headerLinks(header)
    .filter((link) => !phone || !link.url.endsWith(CONTACT_PATH))
    .forEach((link) =>
      row.push({
        ...link,
        atsText: `${link.label}: ${link.url}`,
        ...(OWN_PAGES.includes(link.label)
          ? {}
          : { target: "_blank", rel: "noopener noreferrer" })
      })
    );
  return row.map((link) => ({ ...link, key: link.label }));
}

/**
 * The verification link. The href is the stored value exactly, never
 * trimmed, encoded or rebuilt, so a plus sign in the query string stays a plus sign. Only an
 * http or https value becomes a link.
 */
function verificationUrl(value) {
  return typeof value === "string" && HTTP_URL.test(value) ? value : null;
}

function byNewestDate(left, right) {
  const leftDate = left.dateValue ? String(left.dateValue) : "";
  const rightDate = right.dateValue ? String(right.dateValue) : "";
  if (leftDate === rightDate) {
    return 0;
  }
  return leftDate < rightDate ? 1 : -1;
}

/**
 * The certification block: the current ones newest first with name, issuer and
 * earned month and year, then the retired ones with name and date only.
 */
function certificationBlock(list) {
  const all = list || [];
  const current = all
    .filter((credential) => credential.isRetired !== true)
    .sort(byNewestDate)
    .map((credential, index) => ({
      key: `current-cert-${index}`,
      text: [
        clean(credential.name),
        clean(credential.issuer),
        formatMonthYear(credential.dateValue)
      ]
        .filter((part) => part)
        .join(", ")
    }));
  const retired = all
    .filter((credential) => credential.isRetired === true)
    .sort(byNewestDate)
    .map((credential, index) => ({
      key: `retired-cert-${index}`,
      text: [clean(credential.name), formatMonthYear(credential.dateValue)]
        .filter((part) => part)
        .join(", "),
      line: yearOf(credential.dateValue)
        ? `${clean(credential.name)} (${yearOf(credential.dateValue)})`
        : clean(credential.name)
    }));
  // One line for the retired ones, "Name (Year)" comma separated, newest first.
  const retiredLine = retired.map((cert) => cert.line).join(", ");
  return { current, retired, retiredLine };
}

/**
 * The certification name without the issuer's own prefix: "Salesforce Certified Data 360
 * Consultant" under the issuer "Salesforce" becomes "Data 360 Consultant". A name that does not
 * start with the issuer is kept whole.
 */
export function shortCertName(name, issuer) {
  const full = clean(name);
  const vendor = clean(issuer);
  if (!vendor || !full.toLowerCase().startsWith(vendor.toLowerCase() + " ")) {
    return full;
  }
  const rest = full
    .slice(vendor.length)
    .trim()
    .replace(/^certified\s+/i, "")
    .trim();
  return rest || full;
}

/**
 * The current certifications grouped by issuer, in order of first appearance (so newest first),
 * each group one flat list "Short Name (Year)" newest first.
 */
function certificationGroupsByIssuer(list) {
  const groups = [];
  const byKey = new Map();
  (list || [])
    .filter((credential) => credential.isRetired !== true)
    .sort(byNewestDate)
    .forEach((credential, index) => {
      const issuer = clean(credential.issuer);
      const groupKey = issuer.toLowerCase();
      if (!byKey.has(groupKey)) {
        const group = {
          key: `cert-group-${groups.length}`,
          issuer,
          hasIssuer: issuer !== "",
          labelText: issuer ? `${issuer}: ` : "",
          certifications: []
        };
        byKey.set(groupKey, group);
        groups.push(group);
      }
      const year = yearOf(credential.dateValue);
      const short = shortCertName(credential.name, issuer);
      byKey.get(groupKey).certifications.push({
        key: `cert-${index}`,
        text: year ? `${short} (${year})` : short
      });
    });
  groups.forEach((group) => {
    group.lineText = group.certifications.map((cert) => cert.text).join(", ");
  });
  return groups;
}

/** Roles that ended before this year fold into the Earlier roles line. */
export const EARLIER_BEFORE_YEAR = 2018;

/**
 * The employer as a role line shows it. A part time role adds "(part time)" after the name,
 * unless the name already says part time, so the resume page, the PDF and the ATS text keep
 * saying it while the employer record carries the plain name. Empty with no employer.
 * @param {string} employer the cleaned employer name
 * @param {boolean} isPartTime the role's part time flag
 * @returns {string} the employer label
 */
export function employerLabel(employer, isPartTime) {
  if (!employer || !isPartTime || /part[\s-]?time/i.test(employer)) {
    return employer;
  }
  return `${employer} (${RESUME_LAYOUT.labels.partTime})`;
}

function toRole(role, roleIndex) {
  const dateRange = formatDateRange(role);
  const isRemote = role.isRemote === true;
  const isPartTime = role.isPartTime === true;
  const datesText = isRemote
    ? `${dateRange} | ${RESUME_LAYOUT.labels.remote}`
    : dateRange;
  const employer = clean(role.employer);
  // A title that already says part time, such as "(freelance, part time)", needs no second tag.
  const titleSaysPartTime = /part[\s-]?time/i.test(clean(role.title));
  const employerText = employerLabel(
    employer,
    isPartTime && !titleSaysPartTime
  );
  return {
    key: role.id || `role-${roleIndex}`,
    title: clean(role.title),
    employer,
    heading: [clean(role.title), employerText]
      .filter((part) => part)
      .join(", "),
    dateRange,
    datesText,
    isRemote,
    isPartTime,
    isCurrent: role.isCurrent === true,
    startDate: role.startDate ? String(role.startDate) : "",
    endDate: role.endDate ? String(role.endDate) : "",
    employerText,
    // Two lines, as in the PDF: the title with its dates, then the employer alone.
    atsLine: [clean(role.title), datesText].filter((part) => part).join(" | "),
    yearRange: formatYearRange(role),
    highlights: (role.highlights || [])
      .map((text, index) => ({
        key: `${role.id || roleIndex}-h${index}`,
        text: clean(text)
      }))
      .filter((highlight) => highlight.text)
  };
}

/**
 * Newest role first, the same order as the home timeline. A current role, or one with no end
 * date, counts as ending last. Then the latest end year, then the latest start year. Roles
 * with the same years read the same, so the full time role goes ahead of the part time one.
 * The exact end date and then the exact start date break any tie left, and the server's order
 * keeps the rest (the sort is stable).
 */
function byNewestRole(left, right) {
  const endOf = (role) => {
    return role.isCurrent || !role.endDate ? "9999" : yearOf(role.endDate);
  };
  if (endOf(left) !== endOf(right)) {
    return endOf(left) < endOf(right) ? 1 : -1;
  }
  const leftStart = yearOf(left.startDate);
  const rightStart = yearOf(right.startDate);
  if (leftStart !== rightStart) {
    return leftStart < rightStart ? 1 : -1;
  }
  if (left.isPartTime !== right.isPartTime) {
    return left.isPartTime ? 1 : -1;
  }
  const leftEnd = left.isCurrent ? "9999-99" : left.endDate;
  const rightEnd = right.isCurrent ? "9999-99" : right.endDate;
  if (leftEnd !== rightEnd) {
    return leftEnd < rightEnd ? 1 : -1;
  }
  if (left.startDate !== right.startDate) {
    return left.startDate < right.startDate ? 1 : -1;
  }
  return 0;
}

/**
 * Groups roles by employer name, in order of first appearance. Inside a group the roles run
 * newest first. A group of several roles carries the overall span, earliest start to latest
 * end, or "Present" when any role in it is current or has no end. A role with no employer
 * stands alone. Highlights stay on their own role.
 */
function groupByEmployer(roles) {
  const groups = [];
  const byKey = new Map();
  roles.forEach((role, index) => {
    const name = role.employer;
    const groupKey = name ? name.toLowerCase() : `none-${index}`;
    if (!byKey.has(groupKey)) {
      const group = {
        key: `employer-${groups.length}`,
        employer: name,
        roles: []
      };
      byKey.set(groupKey, group);
      groups.push(group);
    }
    byKey.get(groupKey).roles.push(role);
  });
  return groups.map((group) => {
    const members = group.roles.slice().sort(byNewestRole);
    const starts = members
      .map((role) => role.startDate)
      .filter(Boolean)
      .sort();
    const ends = members
      .map((role) => role.endDate)
      .filter(Boolean)
      .sort();
    const open = members.some((role) => role.isCurrent || !role.endDate);
    const spanText = formatDateRange({
      startDate: starts[0],
      endDate: open ? null : ends[ends.length - 1],
      isCurrent: open
    });
    const isStacked = members.length > 1;
    // The heading names the employer once. It says part time only when every role there does.
    const headingText = isStacked
      ? employerLabel(
          group.employer,
          members.every(
            (role) => role.isPartTime && !/part[\s-]?time/i.test(role.title)
          )
        )
      : "";
    return {
      key: group.key,
      employer: group.employer,
      spanText,
      isSingle: members.length === 1,
      isStacked,
      headingText,
      // A role under a heading drops its own employer line, unless its label differs from the
      // heading's, so no fact is lost.
      roles: members.map((role) => ({
        ...role,
        showEmployer:
          role.employerText !== "" &&
          (!isStacked || role.employerText !== headingText)
      }))
    };
  });
}

/**
 * The one line for the past roles with no highlights: "Title, Employer (2017 to 2021)" for
 * each, joined by a middle dot.
 */
function earlierRolesText(roles) {
  return roles
    .map((role) => {
      return role.yearRange
        ? `${role.heading} (${role.yearRange})`
        : role.heading;
    })
    .join(" · ");
}

/**
 * The skills of one category that fit on one line with its label, in the read's order. The
 * first skill always prints, and the line stops at the first skill that would pass
 * RESUME_LAYOUT.skills.lineChars, so a shorter skill further down never jumps ahead of a
 * stronger one.
 */
function skillsOnOneLine(category, skills) {
  const label = clean(category);
  let used = label ? label.length + 1 : 0;
  const shown = [];
  for (const skill of skills) {
    // A space after the label, or a comma and a space after the skill before it.
    used += skill.length + (shown.length > 0 ? 2 : 1);
    if (shown.length > 0 && used > RESUME_LAYOUT.skills.lineChars) {
      break;
    }
    shown.push(skill);
  }
  return shown;
}

/**
 * The skill groups the resume prints, the same for the preview, the PDF and the ATS text. The
 * read already holds the skills for the focus, with the categories in my category
 * order and each category's skills by my priority and then proficiency. Every category prints,
 * each cut to the first skills that fit on its line. A group left with no skills is dropped.
 */
function shownSkillGroups(groups) {
  return (groups || [])
    .map((group) => ({
      category: group.category,
      skills: skillsOnOneLine(
        group.category,
        (group.skills || []).map(clean).filter(Boolean)
      )
    }))
    .filter((group) => group.skills.length > 0);
}

/**
 * The projects the resume prints, in the read's order. The heading carries the link, and only
 * an http or https value becomes one. A page of my own site opens in place, and any other in a
 * new tab. A project with no heading or no bullet is dropped.
 */
function shownProjects(projects, portfolioUrl) {
  return (projects || [])
    .map((project, index) => {
      const url = verificationUrl(project.url);
      const name = clean(project.name);
      return {
        key: `project-${index}`,
        name,
        url,
        ...(url && !sameSite(url, portfolioUrl)
          ? { target: "_blank", rel: "noopener noreferrer" }
          : {}),
        atsLine: [name, url].filter(Boolean).join(" | "),
        highlights: (project.highlights || [])
          .map(clean)
          .filter(Boolean)
          .map((text, bullet) => ({
            key: `project-${index}-h${bullet}`,
            text
          }))
      };
    })
    .filter((project) => project.name && project.highlights.length > 0);
}

function sectionList(model) {
  const has = {
    experience: model.hasRoles,
    projects: model.hasProjects,
    skills: model.hasSkills,
    certifications: model.hasCertifications,
    education: model.hasEducation
  };
  return RESUME_LAYOUT.sections
    .filter((key) => has[key])
    .map((key) => ({
      key,
      title: RESUME_LAYOUT.labels[key],
      className: `resume-section resume-${key}`,
      isExperience: key === "experience",
      isProjects: key === "projects",
      isSkills: key === "skills",
      isCertifications: key === "certifications",
      isEducation: key === "education"
    }));
}

/**
 * Builds the view model. Keys are stable and unique so the template can
 * iterate without collisions when two highlights or skills share the same text.
 */
export function buildViewModel(resume, options) {
  if (!resume) {
    return null;
  }
  const header =
    options.includeHeader && resume.header
      ? {
          name: clean(resume.header.name),
          // The focus's headline when it has one, otherwise the contact title.
          title: clean(resume.headline) || clean(resume.header.title),
          // The summary for the focus, chosen on the server. Null prints no summary line.
          careerObjective: clean(resume.summary),
          links: contactRow(resume.header, options.phone)
        }
      : null;

  // Sorted once here, so the page, the PDF and the ATS text all read the same order.
  const allRoles = (resume.roles || []).map(toRole).sort(byNewestRole);
  // A role that ended before EARLIER_BEFORE_YEAR folds into Earlier roles, with or without
  // highlights, and so does a part time role that has ended. Every other role prints. That
  // leaves the page to my recent full time roles and my projects.
  const isEarlier = (role) =>
    !role.isCurrent &&
    ((role.isPartTime && role.endDate !== "") ||
      Number(yearOf(role.endDate) || yearOf(role.startDate) || "9999") <
        EARLIER_BEFORE_YEAR);
  const roles = allRoles.filter((role) => !isEarlier(role));
  const earlier = allRoles.filter(isEarlier);
  // A current role with no highlight still prints, so I can tag it.
  const bareCurrentRoles = roles
    .filter((role) => role.isCurrent && role.highlights.length === 0)
    .map((role) => role.heading);

  const skillGroups = options.includeSkills
    ? shownSkillGroups(resume.skillGroups).map((group, index) => ({
        key: `skills-${index}`,
        category: clean(group.category),
        labelText: clean(group.category) ? `${clean(group.category)}: ` : "",
        skillsText: group.skills.map(clean).join(", "),
        count: group.skills.length
      }))
    : [];

  const projects = shownProjects(
    resume.projects,
    resume.header && resume.header.portfolioUrl
  );
  const certificationGroups = certificationBlock(resume.certifications);
  const certificationCount =
    certificationGroups.current.length + certificationGroups.retired.length;
  const education = (resume.education || []).map((credential, index) => ({
    key: `edu-${index}`,
    text: credentialLine(credential)
  }));
  const verifyUrl = verificationUrl(resume.credentialVerificationUrl);

  const model = {
    header,
    roles,
    employers: groupByEmployer(roles),
    bareCurrentRoles,
    earlierRoles: earlier.length
      ? {
          label: RESUME_LAYOUT.labels.earlierRoles,
          labelText: `${RESUME_LAYOUT.labels.earlierRoles}: `,
          text: earlierRolesText(earlier),
          displayText: earlierRolesText(earlier).replace(
            / \u00B7 /g,
            " \u00B7\u00A0"
          ),
          count: earlier.length
        }
      : null,
    projects,
    skillGroups,
    currentCertifications: certificationGroups.current,
    certificationGroups: certificationGroupsByIssuer(resume.certifications),
    retiredCertifications: certificationGroups.retired,
    retiredLine: certificationGroups.retiredLine,
    verificationUrl: verifyUrl,
    verifyLabel: RESUME_LAYOUT.labels.verify,
    retiredLabel: RESUME_LAYOUT.labels.retired,
    education,
    hasHeader: header !== null,
    // The summary has its own section in the preview, the PDF and the ATS text.
    hasSummary: header !== null && header.careerObjective !== "",
    summaryLabel: RESUME_LAYOUT.labels.summary,
    retiredLabelText: `${RESUME_LAYOUT.labels.retired}: `,
    // What this focus prints, for the counts under the settings.
    roleCount: roles.length,
    earlierRoleCount: earlier.length,
    projectCount: projects.length,
    skillCount: skillGroups.reduce((sum, group) => sum + group.count, 0),
    certificationCount,
    currentCertificationCount: certificationGroups.current.length,
    retiredCertificationCount: certificationGroups.retired.length,
    hasRoles: allRoles.length > 0,
    hasEarlierRoles: earlier.length > 0,
    hasProjects: projects.length > 0,
    hasSkills: skillGroups.length > 0,
    hasCertifications: certificationCount > 0,
    hasCurrentCertifications: certificationGroups.current.length > 0,
    hasRetiredCertifications: certificationGroups.retired.length > 0,
    hasVerificationLink:
      verifyUrl !== null && certificationGroups.current.length > 0,
    hasEducation: education.length > 0,
    isEmpty:
      header === null &&
      allRoles.length === 0 &&
      projects.length === 0 &&
      skillGroups.length === 0 &&
      certificationCount === 0 &&
      education.length === 0
  };
  model.sections = sectionList(model);
  return model;
}

/**
 * Flattens the view model into typed lines for the ATS text, sections in the spec's order.
 * Kinds: name, title, meta, text, heading, subheading, entry, detail, bullet, spacer.
 */
export function buildLines(model) {
  const lines = [];
  if (!model) {
    return lines;
  }
  const push = (kind, text) => lines.push({ kind, text });
  const section = (title) => {
    if (lines.length > 0) {
      push("spacer", "");
    }
    push("heading", title);
  };

  if (model.header) {
    if (model.header.name) {
      push("name", model.header.name);
    }
    if (model.header.title) {
      push("title", model.header.title);
    }
    model.header.links.forEach((link) => push("meta", link.atsText));
    if (model.header.careerObjective) {
      section(RESUME_LAYOUT.labels.summary);
      push("text", model.header.careerObjective);
    }
  }

  model.sections.forEach((entry) => {
    section(entry.title);
    if (entry.isExperience) {
      let printed = 0;
      model.employers.forEach((group) => {
        group.roles.forEach((role) => {
          if (printed > 0) {
            push("spacer", "");
          }
          printed += 1;
          push("entry", role.atsLine);
          if (role.employerText) {
            // The ATS text repeats the employer on every role. The PDF names it once over a
            // stacked group, so the line is marked for the reading order check.
            lines.push({
              kind: "detail",
              text: role.employerText,
              underHeading: group.isStacked
            });
          }
          role.highlights.forEach((highlight) =>
            push("bullet", highlight.text)
          );
        });
      });
      if (model.earlierRoles) {
        if (model.roles.length > 0) {
          push("spacer", "");
        }
        push("text", `${model.earlierRoles.label}: ${model.earlierRoles.text}`);
      }
    } else if (entry.isProjects) {
      model.projects.forEach((project, index) => {
        if (index > 0) {
          push("spacer", "");
        }
        push("entry", project.atsLine);
        project.highlights.forEach((highlight) =>
          push("bullet", highlight.text)
        );
      });
    } else if (entry.isSkills) {
      model.skillGroups.forEach((group) =>
        push(
          "text",
          group.category
            ? `${group.category}: ${group.skillsText}`
            : group.skillsText
        )
      );
    } else if (entry.isCertifications) {
      model.currentCertifications.forEach((cert) => push("text", cert.text));
      if (model.hasVerificationLink) {
        push("text", `${model.verifyLabel}: ${model.verificationUrl}`);
      }
      if (model.hasRetiredCertifications) {
        push("subheading", model.retiredLabel);
        model.retiredCertifications.forEach((cert) => push("text", cert.text));
      }
    } else if (entry.isEducation) {
      model.education.forEach((credential) => push("text", credential.text));
    }
  });

  return lines;
}

/**
 * Plain text for applicant tracking systems: no tables, no columns, upper case
 * section headings and "- " bullets.
 */
export function toAtsText(lines) {
  return lines
    .map((line) => {
      if (line.kind === "heading") {
        return line.text.toUpperCase();
      }
      if (line.kind === "bullet") {
        return `- ${line.text}`;
      }
      return line.text;
    })
    .join("\n");
}

/**
 * Draws the model into a jsPDF document as real text (selectable, in reading order), with the
 * sizes, spacing, colours and section order from resumeLayout.js, through the shared block
 * writer in c/documentPdf. A role keeps its title, dates, employer and first bullet together and
 * lets the later bullets flow onto the next page, each bullet whole. A skill group and the header
 * never split, and a section title always has its first entry under it. A page that opens inside
 * a section repeats the section title with "(continued)". Links are clickable. When
 * trace is an array, every drawn piece is pushed onto it as { section, kind, text, page, y } in
 * drawing order.
 * @param {object} doc a jsPDF document in points
 * @param {object} model the view model from buildViewModel
 * @param {object} options { family, trace, title, tagged }: the registered font family (the
 *                 spec's fallback when not given), an optional trace array, the document title
 *                 and whether to tag the document for PDF/UA. The title and the language "en"
 *                 are written to the document properties
 * @returns {object} the document
 */
export function writePdf(doc, model, options = {}) {
  const layout = RESUME_LAYOUT;
  const writer = createPdfWriter(doc, {
    family: options.family,
    trace: options.trace,
    layout,
    tagged: options.tagged,
    title: options.title || "Resume",
    language: PDF_LANGUAGE
  });
  const { type, space, marks } = layout;
  if (options.title && typeof doc.setProperties === "function") {
    doc.setProperties({ title: options.title });
  }
  if (typeof doc.setLanguage === "function") {
    doc.setLanguage(PDF_LANGUAGE);
  }
  const { margin, width, textRow, block, paragraph, labelled, measure, shown } =
    writer;

  // Certifications and education are one left aligned column, the same as experience and skills.
  const leftItems = (kind, texts, style) => {
    texts.forEach((text) => {
      block(paragraph(kind, text, style), space.itemGap);
    });
  };

  // Adds the bullets under a heading's rows, each bullet whole. Returns how many rows stay
  // together at the top of the block, the heading and its first bullet. Later bullets may flow
  // onto the next page.
  const addBullets = (rows, highlights) => {
    let keep = rows.length;
    highlights.forEach((highlight, bulletIndex) => {
      const bulletRows = paragraph(
        "bullet",
        highlight.text,
        type.bullet,
        space.bulletIndent
      );
      bulletRows[0].pieces.unshift({
        kind: "marker",
        text: marks.bullet,
        x: margin + space.bulletMarker,
        style: type.bullet
      });
      bulletRows[bulletRows.length - 1].height += space.itemGap;
      bulletRows.forEach((row) => {
        row.group = bulletIndex;
      });
      rows.push(...bulletRows);
      if (bulletIndex === 0) {
        keep = rows.length;
      }
    });
    return keep;
  };

  // A section title: upper case with the rule under it, kept with the first entry below it.
  const sectionTitle = (title) => {
    writer.setSection(title);
    if (writer.blockCount > 0) {
      writer.spacer(space.sectionBefore);
    }
    const titleRow = textRow(
      [
        {
          kind: "section",
          text: shown(title, type.sectionTitle),
          x: margin
        }
      ],
      type.sectionTitle,
      space.ruleGap + space.ruleWidth
    );
    titleRow.rule = true;
    block([titleRow], space.sectionTitleAfter, true, { isSectionTitle: true });
  };

  // Header: centred name, title and links side by side. The summary follows under its own
  // section title, as in the ATS text, so both read in the same order.
  const header = model.header;
  writer.header(header ? { ...header, careerObjective: "" } : header);
  if (header && header.careerObjective) {
    sectionTitle(layout.labels.summary);
    block(
      paragraph("summary", header.careerObjective, type.summary),
      space.itemGap
    );
  }

  model.sections.forEach((entry) => {
    sectionTitle(entry.title);

    if (entry.isExperience) {
      model.employers.forEach((group) => {
        group.roles.forEach((role, roleIndex) => {
          const heading = role.title;
          const datesWidth = measure(role.datesText, type.roleDates);
          writer.setType(type.roleHeading);
          const rows = wrapText(
            doc,
            heading,
            width - datesWidth - space.linkGap * 2,
            width
          ).map((part, index) =>
            textRow(
              index === 0
                ? [
                    { kind: "role", text: part, x: margin },
                    {
                      kind: "dates",
                      text: role.datesText,
                      x: margin + width - datesWidth,
                      style: type.roleDates
                    }
                  ]
                : [{ kind: "role", text: part, x: margin }],
              type.roleHeading
            )
          );
          // A group of several roles names the employer once, on a row of its own over the
          // first role, and keeps it with that role. Every other role reads title with its
          // dates, then the employer alone on the next line.
          if (group.isStacked && roleIndex === 0) {
            rows.unshift(
              textRow(
                [{ kind: "employer", text: group.headingText, x: margin }],
                type.roleHeading
              )
            );
          }
          const employerText = role.showEmployer ? role.employerText : "";
          if (employerText) {
            rows.push(
              textRow(
                [{ kind: "employer", text: employerText, x: margin }],
                type.roleHeading
              )
            );
          }
          const keep = addBullets(rows, role.highlights);
          block(rows, space.roleAfter, false, { keep });
        });
      });
      if (model.earlierRoles) {
        block(
          labelled(
            "earlier",
            model.earlierRoles.label,
            model.earlierRoles.text,
            type.text,
            type.label
          ),
          space.itemGap
        );
      }
    } else if (entry.isProjects) {
      // The heading in bold, linked when it has an address, then its bullets, like a role.
      model.projects.forEach((project, index) => {
        const rows = paragraph(
          project.url ? "project-link" : "project",
          project.name,
          type.roleHeading
        );
        if (project.url) {
          rows.forEach((row) => {
            row.pieces[0].url = project.url;
          });
        }
        const keep = addBullets(rows, project.highlights);
        const last = index === model.projects.length - 1;
        block(rows, last ? 0 : space.itemGap * 2, false, { keep });
      });
    } else if (entry.isSkills) {
      model.skillGroups.forEach((group) => {
        block(
          group.category
            ? labelled(
                "skill",
                group.category,
                group.skillsText,
                type.text,
                type.label
              )
            : paragraph("skill", group.skillsText, type.text),
          space.itemGap
        );
      });
    } else if (entry.isCertifications) {
      // One line per issuer: the issuer label, then the names with their years.
      model.certificationGroups.forEach((group) => {
        block(
          group.hasIssuer
            ? labelled(
                "cert",
                group.issuer,
                group.lineText,
                type.text,
                type.label
              )
            : paragraph("cert", group.lineText, type.text),
          space.itemGap
        );
      });
      if (model.hasVerificationLink) {
        block(
          [
            textRow(
              [
                {
                  kind: "verify",
                  text: model.verifyLabel,
                  url: model.verificationUrl,
                  x: margin
                }
              ],
              type.text
            )
          ],
          space.itemGap
        );
      }
      if (model.hasRetiredCertifications) {
        block(
          labelled(
            "retired",
            model.retiredLabel,
            model.retiredLine,
            type.text,
            type.label
          ),
          space.itemGap
        );
      }
    } else if (entry.isEducation) {
      leftItems(
        "education",
        model.education.map((credential) => credential.text),
        type.text
      );
    }
  });

  return writer.draw();
}

/**
 * The PDF document title: my name, "resume," and the focus label, for example
 * "Ryan Bumstead resume, Platform Architect". Falls back to "Resume" with no name and drops
 * the focus when none is given.
 * @param {object} model the view model from buildViewModel
 * @param {string} focusLabel the visitor label of the chosen focus
 * @returns {string} the title
 */
export function pdfTitle(model, focusLabel) {
  const name = clean(model && model.header && model.header.name);
  const base = name ? `${name} resume` : "Resume";
  return focusLabel ? `${base}, ${focusLabel}` : base;
}

export function pdfFileName(model, persona) {
  const name = model && model.header && model.header.name;
  const base = fileNamePart(name || "Resume", "_");
  const suffix = persona ? `_${persona}` : "";
  return name ? `${base}_Resume${suffix}.pdf` : `${base}${suffix}.pdf`;
}
