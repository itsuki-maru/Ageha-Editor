export default function installViewerInteractions(window, document, copiedLabel) {
  document.addEventListener("click", (e) => {
    const target = e.target;
    if (!(target instanceof window.HTMLElement) || !target.classList.contains("copy-btn")) return;

    const codeId = target.dataset.target;
    const codeElem = document.getElementById(codeId || "");
    if (!codeElem) return;

    navigator.clipboard.writeText(codeElem.textContent || "");
    const existingTooltip = target.parentElement?.querySelector(".copy-tooltip");
    if (existingTooltip) existingTooltip.remove();

    const tooltip = document.createElement("div");
    tooltip.textContent = copiedLabel;
    tooltip.className = "copy-tooltip";
    target.parentElement?.appendChild(tooltip);

    setTimeout(() => {
      tooltip.style.opacity = "0";
      setTimeout(() => tooltip.remove(), 300);
    }, 1000);
  });

  var body = document.body;
  var toc = document.getElementById("ageha-toc");
  var toggle = document.getElementById("ageha-toc-toggle");
  if (!toc || !toggle) return;

  var storageKey = "ageha.viewer.tocCollapsed";
  var mobileQuery = window.matchMedia("(max-width: 720px)");
  try {
    var storedCollapsed = window.localStorage.getItem(storageKey);
    if (storedCollapsed === "true" || (storedCollapsed === null && mobileQuery.matches)) {
      body.classList.add("toc-collapsed");
    }
  } catch (_) {}

  function syncToggleLabel() {
    var collapsed = body.classList.contains("toc-collapsed");
    toggle.textContent = collapsed ? "目次を表示" : "目次を隠す";
    toggle.setAttribute("aria-expanded", collapsed ? "false" : "true");
  }

  toggle.addEventListener("click", function () {
    body.classList.toggle("toc-collapsed");
    try {
      window.localStorage.setItem(storageKey, body.classList.contains("toc-collapsed") ? "true" : "false");
    } catch (_) {}
    syncToggleLabel();
  });

  document.addEventListener("click", function (e) {
    if (!mobileQuery.matches || body.classList.contains("toc-collapsed")) return;
    var target = e.target;
    if (!(target instanceof window.HTMLElement)) return;
    if (toc.contains(target) || toggle.contains(target)) return;

    body.classList.add("toc-collapsed");
    try {
      window.localStorage.setItem(storageKey, "true");
    } catch (_) {}
    syncToggleLabel();
  });

  var links = Array.from(toc.querySelectorAll("a[href^='#']"));
  var headings = links
    .map(function (link) {
      var id = decodeURIComponent(link.getAttribute("href").slice(1));
      return document.getElementById(id);
    })
    .filter(Boolean);

  function setActive(id) {
    links.forEach(function (link) {
      link.classList.toggle("active", link.getAttribute("href") === "#" + encodeURIComponent(id));
    });
  }

  function getHeadingTop(heading) {
    return heading.getBoundingClientRect().top + window.scrollY - 16;
  }

  function scrollToHeading(id, behavior) {
    var heading = document.getElementById(id);
    if (!heading) return;
    window.scrollTo({ top: getHeadingTop(heading), behavior: behavior || "auto" });
    setActive(id);
  }

  function scheduleScrollCorrection(id) {
    [100, 300, 700, 1200].forEach(function (delay) {
      window.setTimeout(function () {
        scrollToHeading(id, "auto");
      }, delay);
    });
  }

  function correctAfterPendingImages(id) {
    var pendingImages = Array.from(document.images).filter(function (image) {
      return !image.complete;
    });

    pendingImages.forEach(function (image) {
      var correct = function () {
        scrollToHeading(id, "auto");
      };
      image.addEventListener("load", correct, { once: true });
      image.addEventListener("error", correct, { once: true });
    });
  }

  links.forEach(function (link) {
    link.addEventListener("click", function (e) {
      var rawHref = link.getAttribute("href") || "";
      if (!rawHref.startsWith("#")) return;

      var id = decodeURIComponent(rawHref.slice(1));
      if (!document.getElementById(id)) return;

      e.preventDefault();
      scrollToHeading(id, "smooth");
      correctAfterPendingImages(id);
      scheduleScrollCorrection(id);

      try {
        window.history.pushState(null, "", "#" + encodeURIComponent(id));
      } catch (_) {}

      if (mobileQuery.matches) {
        body.classList.add("toc-collapsed");
        try {
          window.localStorage.setItem(storageKey, "true");
        } catch (_) {}
        syncToggleLabel();
      }
    });
  });

  if ("IntersectionObserver" in window && headings.length > 0) {
    var visible = new Map();
    var observer = new window.IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) visible.set(entry.target.id, entry.boundingClientRect.top);
        else visible.delete(entry.target.id);
      });

      var active = Array.from(visible.entries()).sort(function (a, b) { return a[1] - b[1]; })[0];
      if (active) setActive(active[0]);
    }, { rootMargin: "0px 0px -70% 0px", threshold: 0 });

    headings.forEach(function (heading) { observer.observe(heading); });
  }

  syncToggleLabel();

  window.addEventListener("load", function () {
    if (!window.location.hash) return;
    var id = decodeURIComponent(window.location.hash.slice(1));
    if (!document.getElementById(id)) return;
    scrollToHeading(id, "auto");
    correctAfterPendingImages(id);
    scheduleScrollCorrection(id);
  });
}
