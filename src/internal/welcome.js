// Validation = the only moment the language is stored; then the tab goes to the configured home page.
document.getElementById('continue').addEventListener('click', async () => {
  const { lang } = await window.guppyInternal.i18n.get(); // effective language (the system's until a choice is made)
  const { homepage } = await window.guppyInternal.settings.set({ language: lang });
  await window.guppyInternal.openUrl(homepage);
});
