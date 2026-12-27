// 공유한 노트의 화면에서 도는 하나뿐인 스크립트: 도표 그리기, 이미지 크게 보기, 코드 복사. 돌지 않아도 글은 모두 읽힌다.
// 노트의 글은 이 스크립트의 자료일 뿐이다. 글을 HTML 로 넣지 않는다(도표는 mermaid 의 strict 가 거른 SVG 다).
(() => {
  const words = document.currentScript.dataset;

  const viewer = document.createElement("dialog");
  viewer.className = "viewer";
  const close = Object.assign(document.createElement("button"), { type: "button", textContent: words.close });
  const stage = document.createElement("div");
  stage.className = "viewer-body";
  viewer.append(close, stage);
  document.body.append(viewer);
  close.addEventListener("click", () => viewer.close());
  stage.addEventListener("click", (e) => {
    if (e.target === stage) viewer.close();
  });
  const zoomable = (el, copy) => {
    const button = Object.assign(document.createElement("button"), { type: "button", className: "zoom" });
    button.setAttribute("aria-label", el.alt ? `${el.alt}, ${words.zoom}` : words.zoom);
    el.replaceWith(button);
    button.append(el);
    button.addEventListener("click", () => {
      stage.replaceChildren(copy());
      viewer.showModal();
    });
  };

  for (const img of document.querySelectorAll("article img")) {
    if (!img.closest("a")) zoomable(img, () => Object.assign(new Image(), { src: img.src, alt: img.alt }));
  }

  for (const pre of document.querySelectorAll("article pre:not(.diagram-source)")) {
    const wrap = Object.assign(document.createElement("div"), { className: "code" });
    const button = Object.assign(document.createElement("button"), { type: "button", className: "copy", textContent: words.copy });
    pre.replaceWith(wrap);
    wrap.append(pre, button);
    button.addEventListener("click", () => {
      // 출처가 없는 화면에서는 navigator.clipboard 가 막힌다
      const selection = getSelection();
      selection.selectAllChildren(pre);
      if (document.execCommand("copy")) {
        button.textContent = words.copied;
        setTimeout(() => (button.textContent = words.copy), 1500);
      }
      selection.removeAllRanges();
    });
  }

  const diagrams = [...document.querySelectorAll("article .diagram")].map((at) => ({ at, source: at.textContent }));
  if (diagrams.length === 0 || !window.mermaid) return;
  const dark = matchMedia("(prefers-color-scheme: dark)");
  let round = 0;
  const draw = async () => {
    const mine = ++round;
    window.mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: dark.matches ? "dark" : "default",
      htmlLabels: false,
      flowchart: { htmlLabels: false },
      fontFamily: getComputedStyle(document.body).fontFamily,
    });
    for (const [i, { at, source }] of diagrams.entries()) {
      const id = `diagram-${mine}-${i}`;
      try {
        const { svg } = await window.mermaid.render(id, source);
        if (mine !== round) return;
        const box = document.createElement("div");
        box.innerHTML = svg;
        at.replaceChildren(box.firstElementChild);
        zoomable(at.firstElementChild, () => at.querySelector("svg").cloneNode(true));
      } catch {
        // 그릴 수 없는 도표는 원문을 그대로 보인다. mermaid 가 남긴 오류 그림을 치운다
        document.getElementById(`d${id}`)?.remove();
      }
    }
  };
  void draw();
  dark.addEventListener("change", () => void draw());
})();
