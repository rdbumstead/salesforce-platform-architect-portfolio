import {
  SECTION_ATTRIBUTE,
  SECTION_JUMP_EVENT,
  jumpTo,
  onSectionJump,
  revealSection
} from "c/sectionJump";

function section(name) {
  const element = document.createElement("h2");
  element.setAttribute(SECTION_ATTRIBUTE, name);
  element.scrollIntoView = jest.fn();
  element.focus = jest.fn();
  return element;
}

describe("c/sectionJump", () => {
  it("sends the section name on the document", () => {
    const listener = jest.fn();
    document.addEventListener(SECTION_JUMP_EVENT, listener);
    expect(jumpTo("decisions")).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0].detail).toEqual({ section: "decisions" });
    document.removeEventListener(SECTION_JUMP_EVENT, listener);
  });

  it("sends nothing without a section", () => {
    const listener = jest.fn();
    document.addEventListener(SECTION_JUMP_EVENT, listener);
    expect(jumpTo("")).toBe(false);
    expect(jumpTo(undefined)).toBe(false);
    expect(listener).not.toHaveBeenCalled();
    document.removeEventListener(SECTION_JUMP_EVENT, listener);
  });

  it("calls back with the section name until it is removed", () => {
    const callback = jest.fn();
    const stop = onSectionJump(callback);
    jumpTo("matrix");
    expect(callback).toHaveBeenCalledWith("matrix");
    stop();
    jumpTo("matrix");
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it("returns a harmless remover for a bad call", () => {
    expect(() => onSectionJump(undefined)()).not.toThrow();
  });

  it("scrolls to and focuses the named section without a second scroll", () => {
    const host = document.createElement("div");
    const target = section("outcome");
    host.appendChild(section("context"));
    host.appendChild(target);
    expect(revealSection(host, "outcome")).toBe(true);
    expect(target.scrollIntoView).toHaveBeenCalledWith(
      expect.objectContaining({ block: "start" })
    );
    expect(target.getAttribute("tabindex")).toBe("-1");
    expect(target.focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it("keeps a tabindex the section already has", () => {
    const host = document.createElement("div");
    const target = section("chain");
    target.setAttribute("tabindex", "0");
    host.appendChild(target);
    revealSection(host, "chain");
    expect(target.getAttribute("tabindex")).toBe("0");
  });

  it("opens closed details around a folded section", () => {
    const host = document.createElement("div");
    const outer = document.createElement("details");
    const inner = document.createElement("details");
    const target = section("revisit");
    inner.appendChild(target);
    outer.appendChild(inner);
    host.appendChild(outer);
    expect(revealSection(host, "revisit")).toBe(true);
    expect(outer.open).toBe(true);
    expect(inner.open).toBe(true);
  });

  it("answers false for a section it does not hold or a missing template", () => {
    const host = document.createElement("div");
    host.appendChild(section("context"));
    expect(revealSection(host, "decisions")).toBe(false);
    expect(revealSection(null, "decisions")).toBe(false);
    expect(revealSection(host, "")).toBe(false);
  });
});
