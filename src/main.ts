import {
  Notice,
  Plugin,
  type Editor,
  type MarkdownPostProcessorContext,
} from "obsidian";
import { regroupText, ungroupText } from "./grocery";
import { GroceryButtonsWidget } from "./grocery-buttons";
import { MapWidget } from "./map-block";
import { createMapEditorExtension } from "./map-editor-ext";
import { getMapSyncState, updateMapSyncState } from "./map-sync";
import { PlaceSuggest } from "./place-suggest";
import { StarchartWidget } from "./starchart-block";

export default class HouseholdPlugin extends Plugin {
  async onload() {
    this.addCommand({
      id: "group-groceries",
      name: "Group selection by department",
      editorCallback: (editor) => this.groupSelection(editor),
    });

    this.addCommand({
      id: "ungroup-groceries",
      name: "Ungroup selection (flatten list)",
      editorCallback: (editor) => this.ungroupSelection(editor),
    });

    this.registerMarkdownCodeBlockProcessor(
      "starchart",
      (source, el, ctx: MarkdownPostProcessorContext) => {
        ctx.addChild(new StarchartWidget(source, ctx, this.app, el));
      },
    );

    this.registerMarkdownCodeBlockProcessor(
      "grocery-buttons",
      (source, el, ctx: MarkdownPostProcessorContext) => {
        ctx.addChild(new GroceryButtonsWidget(source, ctx, this.app, el));
      },
    );

    this.registerMarkdownCodeBlockProcessor(
      "map",
      (source, el, ctx: MarkdownPostProcessorContext) => {
        ctx.addChild(new MapWidget(source, ctx, this.app, el));
      },
    );

    this.addCommand({
      id: "toggle-map-focus",
      name: "Toggle map focus mode",
      callback: () => {
        const file = this.app.workspace.getActiveFile();
        if (!file) return;
        const prev = getMapSyncState(file.path).focusMode;
        updateMapSyncState(file.path, { focusMode: !prev });
      },
    });

    this.registerEditorSuggest(new PlaceSuggest(this.app));
    this.registerEditorExtension(createMapEditorExtension());
  }

  private groupSelection(editor: Editor): void {
    const selection = editor.getSelection();
    if (!selection.trim()) {
      new Notice("Select the grocery items you want to group.");
      return;
    }
    editor.replaceSelection(regroupText(selection));
  }

  private ungroupSelection(editor: Editor): void {
    const selection = editor.getSelection();
    if (selection.trim()) {
      editor.replaceSelection(ungroupText(selection));
    } else {
      editor.setValue(ungroupText(editor.getValue()));
    }
  }
}
