import { SearchArgumentError, parseCount } from "../searchQuery";

const MAX_RESULTS = 200;

export interface SemanticSearchArguments {
  topK?: number;
  minScore?: number;
  language?: "zh" | "en" | "all";
  rerank?: boolean;
}

/**
 * Arguments of semantic_search and find_similar as clients send them. Values
 * that are null or empty count as left out.
 * @throws SearchArgumentError
 */
export function parseSemanticSearchArguments(args: any): SemanticSearchArguments {
  const topK = parseCount(args.topK, "topK");
  return {
    topK: topK && Math.min(topK, MAX_RESULTS),
    minScore: parseScore(args.minScore),
    language: parseLanguage(args.language),
    rerank: parseRerank(args.rerank),
  };
}

function parseScore(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const score = Number(value);
  if (!(score >= 0 && score <= 1)) {
    throw new SearchArgumentError("minScore must be a number from 0 to 1");
  }
  return score;
}

function parseLanguage(value: unknown): "zh" | "en" | "all" | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (value !== "zh" && value !== "en" && value !== "all") {
    throw new SearchArgumentError(`Invalid language "${value}". Use "zh", "en" or "all".`);
  }
  return value;
}

function parseRerank(value: unknown): boolean | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  throw new SearchArgumentError("rerank must be true or false");
}
