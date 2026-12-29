/**
 * @description       : The layout spec for the resume. The page, fonts, sizes, spacing and
 *                      colours come from c/documentPdf, shared with the cover letter, and this
 *                      file adds the resume's section order and labels. The PDF writer reads it
 *                      in points, and the preview reads the same values as CSS custom properties
 *                      at 1.6 px per point (previewStyle), so a change there changes both.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 10/26/2026
 **/

import {
  DOCUMENT_LAYOUT,
  PREVIEW_PX_PER_PT,
  previewStyle as documentPreviewStyle
} from "c/documentPdf";

export { PREVIEW_PX_PER_PT };

/**
 * The shared document spec plus the resume's own section order and labels. The summary sits
 * under the header, then Certifications, so the credentials are on page one.
 */
export const RESUME_LAYOUT = Object.freeze({
  ...DOCUMENT_LAYOUT,
  space: DOCUMENT_LAYOUT.space,
  sections: Object.freeze([
    "certifications",
    "experience",
    "projects",
    "skills",
    "education"
  ]),
  // Every skill category prints, each on one line of at most this many characters, label
  // included, so each focus fits on two pages. The read keeps my category order and each
  // category's skills by my priority and then proficiency, so a full line keeps the skills I
  // lead with.
  skills: Object.freeze({ lineChars: 98 }),
  labels: Object.freeze({
    summary: "Summary",
    experience: "Experience",
    projects: "Selected projects",
    skills: "Skills",
    certifications: "Certifications",
    education: "Education",
    earlierRoles: "Earlier roles",
    retired: "Retired",
    continued: "continued",
    verify: "Verify on Trailhead",
    remote: "Remote",
    partTime: "part time"
  })
});

/**
 * The spec as CSS custom properties for the preview paper, in a style attribute string.
 * @param {object} layout the layout spec, RESUME_LAYOUT by default
 * @returns {string} "--resume-name-size: 28px; ..." for the preview's style attribute
 */
export function previewStyle(layout = RESUME_LAYOUT) {
  return documentPreviewStyle(layout);
}
