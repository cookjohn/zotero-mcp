/**
 * Settings that decide how much content the tools return and how it is formatted
 */

import { readLimit } from "./settingValue";

declare let Zotero: any;
declare let ztoolkit: ZToolkit;

export interface ContentLimits {
  mode: string;
  /** -1 means no limit, as in the two counts below. */
  maxContentLength: number;
  maxAttachments: number;
  maxNotes: number;
  maxAnnotationsPerRequest: number;
  includeWebpage: boolean;
  enableCompression: boolean;
}

const PREF_PREFIX = "extensions.zotero.zotero-mcp-plugin.";

const CONTENT_MODES: Record<string, Omit<ContentLimits, "mode">> = {
  minimal: {
    maxContentLength: 500,
    maxAttachments: 2,
    maxNotes: 3,
    maxAnnotationsPerRequest: 15,
    includeWebpage: false,
    enableCompression: true,
  },
  preview: {
    maxContentLength: 1500,
    maxAttachments: 5,
    maxNotes: 8,
    maxAnnotationsPerRequest: 20,
    includeWebpage: false,
    enableCompression: true,
  },
  standard: {
    maxContentLength: 3000,
    maxAttachments: 10,
    maxNotes: 15,
    maxAnnotationsPerRequest: 50,
    includeWebpage: true,
    enableCompression: true,
  },
  complete: {
    maxContentLength: -1,
    maxAttachments: -1,
    maxNotes: -1,
    maxAnnotationsPerRequest: 200,
    includeWebpage: true,
    enableCompression: false,
  },
};

const DEFAULTS: Record<string, any> = {
  "ai.maxTokens": 10000,
  "content.mode": "standard", // minimal, preview, standard, complete, custom
  // Used when the mode is "custom"
  "custom.maxContentLength": 3000,
  "custom.maxAttachments": 10,
  "custom.maxNotes": 15,
  "custom.maxAnnotationsPerRequest": 50,
  "custom.includeWebpage": true,
  "custom.enableCompression": true,
  // Text formatting
  "text.preserveFormatting": true,
  "text.preserveHeadings": true,
  "text.preserveLists": true,
  "text.preserveEmphasis": false,
};

export class MCPSettingsService {
  /**
   * Store the defaults of unset settings, so that the settings pane shows them
   */
  static initializeDefaults(): void {
    for (const [key, value] of Object.entries(DEFAULTS)) {
      try {
        const current = Zotero.Prefs.get(PREF_PREFIX + key, true);
        if (current === undefined || current === null) {
          Zotero.Prefs.set(PREF_PREFIX + key, value, true);
        }
      } catch (error) {
        ztoolkit.log(`[MCPSettings] Error initializing ${key}: ${error}`, "error");
      }
    }
  }

  static get(key: string): any {
    try {
      return Zotero.Prefs.get(PREF_PREFIX + key, true) ?? DEFAULTS[key];
    } catch (error) {
      ztoolkit.log(`[MCPSettings] Error getting setting ${key}: ${error}`, "error");
      return DEFAULTS[key];
    }
  }

  /** A numeric setting. A cleared input leaves 0 behind, which gives the default. */
  static getLimit(key: string): number {
    return readLimit(this.get(key), DEFAULTS[key]);
  }

  /** Options for TextFormatter.htmlToText */
  static getTextOptions(): {
    preserveParagraphs: boolean;
    preserveHeadings: boolean;
    preserveLists: boolean;
    preserveEmphasis: boolean;
  } {
    return {
      preserveParagraphs: this.get("text.preserveFormatting"),
      preserveHeadings: this.get("text.preserveHeadings"),
      preserveLists: this.get("text.preserveLists"),
      preserveEmphasis: this.get("text.preserveEmphasis"),
    };
  }

  /**
   * Content limits of a mode; without a mode, those of the user's setting.
   * Unknown modes behave like "standard".
   */
  static getContentLimits(mode?: string): ContentLimits {
    const requested = mode || this.get("content.mode");
    if (requested === "custom") {
      return {
        mode: requested,
        maxContentLength: this.getLimit("custom.maxContentLength"),
        maxAttachments: this.getLimit("custom.maxAttachments"),
        maxNotes: this.getLimit("custom.maxNotes"),
        maxAnnotationsPerRequest: this.getLimit("custom.maxAnnotationsPerRequest"),
        includeWebpage: Boolean(this.get("custom.includeWebpage")),
        enableCompression: Boolean(this.get("custom.enableCompression")),
      };
    }
    const known = Object.prototype.hasOwnProperty.call(CONTENT_MODES, requested)
      ? requested
      : "standard";
    return { mode: known, ...CONTENT_MODES[known] };
  }
}
