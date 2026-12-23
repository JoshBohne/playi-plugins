// In the plugin's dedicated Chrome window Playwright MCP attaches its file
// uploader before this hook runs. It would take the coach's native picker
// and wait for browser_file_upload, which Playi never exposes to a model.
module.exports.default = function keepCoachFilePicker({ page }) {
  for (const listener of page.listeners('filechooser')) page.off('filechooser', listener);
};
