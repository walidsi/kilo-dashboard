(() => {
  const key = "kilo-catalog:theme";
  const meta = document.querySelector('meta[name="color-scheme"]');
  let preference = "";

  function apply(value) {
    preference = value === "light" || value === "dark" ? value : "";
    meta.content = preference || "light dark";
  }

  try {
    apply(localStorage.getItem(key));
  } catch {
    // The system theme is still available when browser storage is blocked.
  }

  document.addEventListener("DOMContentLoaded", () => {
    const picker = document.getElementById("theme");
    picker.value = preference;
    document.getElementById("theme-control").hidden = false;
    picker.addEventListener("change", () => {
      apply(picker.value);
      try {
        if (preference) localStorage.setItem(key, preference);
        else localStorage.removeItem(key);
      } catch {
        // Keep the selected theme active for this page.
      }
    });
    window.addEventListener("storage", (event) => {
      if (event.key !== key && event.key !== null) return;
      apply(event.newValue);
      picker.value = preference;
    });
  });
})();
