// EcomFill main thread. This file is the only code with access to the Figma document.
// The UI iframe in ui.html talks to this thread through plugin messages.

type UiToMainMessage = { type: 'ui-ready' } | { type: 'close-plugin' };

type MainToUiMessage = { type: 'plugin-ready' };

const UI_WIDTH = 360;
const UI_HEIGHT = 640;

figma.showUI(__html__, {
  width: UI_WIDTH,
  height: UI_HEIGHT,
  themeColors: false,
});

figma.ui.onmessage = (message: UiToMainMessage) => {
  if (message.type === 'ui-ready') {
    const reply: MainToUiMessage = { type: 'plugin-ready' };
    figma.ui.postMessage(reply);
    return;
  }

  if (message.type === 'close-plugin') {
    figma.closePlugin();
  }
};
