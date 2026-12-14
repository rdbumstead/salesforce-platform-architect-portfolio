/**
 * @description       : Style rules in skillNetwork.css that a DOM test cannot see. Jest does not
 *                      apply the component stylesheet, so these read the file and check the
 *                      rule that matters: the section count sits tight in its brackets, and a
 *                      skill row with no years keeps its track.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 12/09/2026
 **/
const { readFileSync } = require("fs");
const { join } = require("path");

const css = readFileSync(join(__dirname, "..", "skillNetwork.css"), "utf8")
  .replace(/\r\n/g, "\n")
  .replace(/\/\*[\s\S]*?\*\//g, "");

describe("skillNetwork.css", () => {
  it("takes the letter spacing off the section count, so it reads (3) and not ( 3 )", () => {
    expect(css).toMatch(/\.row-name \{[^}]*letter-spacing:\s*0\.04em/);
    expect(css).toMatch(/\.row-count \{[^}]*letter-spacing:\s*0[;\s]/);
  });

  it("sets the section count in the sans face, because the mono face pads the brackets", () => {
    expect(css).toMatch(
      /\.row-count \{[^}]*font-family:\s*var\(--pf-font-sans\)/
    );
  });

  it("hides the duplicate project item on the phone line only, below 700 px", () => {
    const phone = css.slice(css.indexOf("@media (max-width: 699px)"));
    expect(phone).toMatch(/\.chip-evidence-dup \{[^}]*display:\s*none/);
    expect(phone).toMatch(
      /\.chip-meta-lone \.chip-years-source::after \{[^}]*content:\s*none/
    );
    // No rule outside that block hides it, so the desktop column keeps it.
    const outside = css.slice(0, css.indexOf("@media (max-width: 699px)"));
    expect(outside).not.toMatch(/chip-evidence-dup/);
  });

  it("keeps the years track for a row with no years, empty and not hidden", () => {
    expect(css).not.toMatch(/\.chip-track:empty/);
    expect(css).not.toMatch(/\.chip-track[^{]*\{[^}]*visibility:\s*hidden/);
    const wide = css.slice(css.indexOf("@media (min-width: 700px)"));
    expect(wide).toMatch(/\.chip-track \{[^}]*display:\s*block/);
    expect(wide).toMatch(/\.chip-track \{[^}]*height:\s*10px/);
  });
});
