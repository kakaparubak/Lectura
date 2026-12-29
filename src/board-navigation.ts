export function allowBoardExit(dirty: boolean, saving: boolean, confirmDiscard: () => boolean) {
  return !saving && (!dirty || confirmDiscard());
}
