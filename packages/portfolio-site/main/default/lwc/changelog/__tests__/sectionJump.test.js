/**
 * @description       : The contents list's jump reaches the latest-updates section of c/changelog: the marked
 *                      heading is scrolled to and focused, the listener is removed on disconnect,
 *                      and a section it does not hold is ignored.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @Created           : 12/07/2026
 **/
import { createElement } from "@lwc/engine-dom";
import Changelog from "c/changelog";
import { jumpTo } from "c/sectionJump";

function mount() {
  const element = createElement("c-changelog", { is: Changelog });
  document.body.appendChild(element);
  return element;
}

function mark(element) {
  const target = element.shadowRoot.querySelector(
    '[data-section="latest-updates"]'
  );
  target.scrollIntoView = jest.fn();
  target.focus = jest.fn();
  return target;
}

describe("c-changelog section jump", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("marks one heading as latest-updates", () => {
    const element = mount();
    expect(
      element.shadowRoot.querySelectorAll('[data-section="latest-updates"]')
    ).toHaveLength(1);
  });

  it("scrolls to and focuses the heading when the contents list asks", () => {
    const element = mount();
    const target = mark(element);
    jumpTo("latest-updates");
    expect(target.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(target.focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it("ignores a section it does not hold", () => {
    const element = mount();
    const target = mark(element);
    jumpTo("somewhere-else");
    expect(target.scrollIntoView).not.toHaveBeenCalled();
  });

  it("stops listening once it is removed", () => {
    const element = mount();
    const target = mark(element);
    document.body.removeChild(element);
    jumpTo("latest-updates");
    expect(target.scrollIntoView).not.toHaveBeenCalled();
  });
});
