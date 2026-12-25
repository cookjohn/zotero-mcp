import { loadItems } from "./attachmentText";
import { FulltextService, type ItemMatches } from "./fulltextService";
import { formatItem, formatItemBrief } from "./itemFormatter";
import {
  buildFieldMatcher,
  buildFulltextPattern,
  isYearInRange,
  matchQuality,
  parseYearRange,
} from "./searchQuery";

declare let ztoolkit: ZToolkit;

export class MCPError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = "MCPError";
  }
}

// 定义支持的搜索参数接口
interface SearchParams {
  q?: string;
  key?: string; // 新增 key 用于精确匹配
  title?: string;
  creator?: string;
  year?: string;
  tag?: string; // 向后兼容
  tags?: string | string[]; // 支持字符串或数组
  tagMode?: "any" | "all" | "none";
  tagMatch?: "exact" | "contains" | "startsWith";
  itemType?: string;
  doi?: string;
  isbn?: string;
  collection?: string;
  hasAttachment?: string;
  hasNote?: string;
  limit?: string;
  offset?: string;
  sort?: string;
  direction?: string;
  libraryID?: number; // 添加库ID参数
  includeAttachments?: string; // 是否包含附件
  includeNotes?: string; // 是否包含笔记

  // 全文搜索专用参数
  fulltext?: string; // 全文搜索内容
  fulltextMode?: "attachment" | "note" | "both"; // 全文搜索模式：仅附件、仅笔记、或两者
  fulltextOperator?: "contains" | "exact" | "regex"; // 全文搜索操作符

  // 高级搜索参数
  titleOperator?: "contains" | "exact" | "startsWith" | "endsWith" | "regex";
  creatorOperator?: "contains" | "exact" | "startsWith" | "endsWith";
  yearRange?: string; // 格式: "2020-2023" 或 "2020-" 或 "-2023"
  dateAdded?: string; // ISO日期字符串
  dateAddedRange?: string; // 格式: "2023-01-01,2023-12-31"
  dateModified?: string;
  dateModifiedRange?: string;
  publicationTitle?: string;
  publicationTitleOperator?: "contains" | "exact";
  abstractText?: string;
  abstractOperator?: "contains" | "regex";
  language?: string;
  rights?: string;
  url?: string;
  extra?: string;
  numPages?: string;
  numPagesRange?: string; // 格式: "100-500"

  // 布尔查询支持
  booleanQuery?: string; // 高级布尔查询字符串
  fieldQueries?: FieldQuery[]; // 结构化字段查询

  // 结果相关性和排序
  relevanceScoring?: "true" | "false";
  boostFields?: string; // 逗号分隔的字段列表，用于提升相关性权重

  // 保存的搜索
  savedSearchName?: string;
  saveSearch?: "true" | "false";
}

// 字段查询结构
interface FieldQuery {
  field: string;
  operator:
    | "contains"
    | "exact"
    | "startsWith"
    | "endsWith"
    | "regex"
    | "range"
    | "gt"
    | "lt"
    | "gte"
    | "lte";
  value: string;
  boost?: number; // 权重提升因子
}

// 相关性评分结果
interface ScoredItem {
  item: Zotero.Item;
  relevanceScore: number;
  matchedFields: string[];
}

// 定义支持的排序字段
const SUPPORTED_SORT_FIELDS = [
  "date",
  "year",
  "title",
  "creator",
  "dateAdded",
  "dateModified",
  "relevance",
];

/**
 * 使用预计算排序键排序 items（Schwartzian transform），每 200 条让出主线程。
 * 没有值的条目始终排在最后。
 */
async function sortItemsWithYield(
  items: Zotero.Item[],
  sort: string,
  direction: string,
): Promise<Zotero.Item[]> {
  const entries: Array<{ item: Zotero.Item; key: string }> = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    let key: string;
    if (sort === "creator") {
      key = item.getCreators().map((c) => c.lastName).join(", ");
    } else if (sort === "date" || sort === "year") {
      // "2019-05-00 May 2019": sortable, and also set for patents and cases
      key = String(item.getField("date", true, true) || "");
      if (key.startsWith("0000")) key = "";
    } else {
      key = String(item.getField(sort as any) || "");
    }
    entries.push({ item, key });

    if (i > 0 && i % 200 === 0) {
      await new Promise(resolve => setTimeout(resolve, 0));
    }
  }

  const collator = new Intl.Collator(Zotero.locale || undefined, { numeric: true });
  const isDate = !["title", "creator"].includes(sort);
  const sign = direction === "asc" ? 1 : -1;
  entries.sort((a, b) => {
    if (!a.key || !b.key) return Number(!a.key) - Number(!b.key);
    const order = isDate
      ? a.key < b.key ? -1 : a.key > b.key ? 1 : 0
      : collator.compare(a.key, b.key);
    return sign * order;
  });
  return entries.map((entry) => entry.item);
}

/** Put IDs in the order in which the items were added or changed. */
async function sortIDsByTimestamp(
  ids: number[],
  libraryID: number,
  column: "dateAdded" | "dateModified",
  direction: string,
): Promise<number[]> {
  const order = direction === "asc" ? "ASC" : "DESC";
  const all = (await Zotero.DB.columnQueryAsync(
    `SELECT itemID FROM items WHERE libraryID=? ORDER BY ${column} ${order}, itemID ${order}`,
    [libraryID],
  )) as number[];
  const wanted = new Set(ids);
  return all.filter((id) => wanted.has(id));
}

// 高级搜索辅助函数

/**
 * 解析日期范围字符串
 * @param rangeStr 格式: "2020-2023" 或 "2020-" 或 "-2023" 或 "2023-01-01,2023-12-31"
 * @returns {start: Date|null, end: Date|null}
 */
function parseDateRange(rangeStr: string): {
  start: Date | null;
  end: Date | null;
} {
  if (!rangeStr) return { start: null, end: null };

  // 处理逗号分隔的日期格式
  if (rangeStr.includes(",")) {
    const [startStr, endStr] = rangeStr.split(",").map((s) => s.trim());
    return {
      start: startStr ? new Date(startStr) : null,
      end: endStr ? new Date(endStr) : null,
    };
  }

  // 处理连字符分隔的年份格式
  if (rangeStr.includes("-")) {
    const parts = rangeStr.split("-");
    if (parts.length === 2) {
      const [startYear, endYear] = parts;
      return {
        start: startYear ? new Date(`${startYear}-01-01`) : null,
        end: endYear ? new Date(`${endYear}-12-31`) : null,
      };
    }
  }

  return { start: null, end: null };
}

/**
 * 解析数值范围字符串
 * @param rangeStr 格式: "100-500" 或 "100-" 或 "-500"
 * @returns {min: number|null, max: number|null}
 */
function parseNumberRange(rangeStr: string): {
  min: number | null;
  max: number | null;
} {
  if (!rangeStr) return { min: null, max: null };

  if (rangeStr.includes("-")) {
    const parts = rangeStr.split("-");
    if (parts.length === 2) {
      const [minStr, maxStr] = parts;
      return {
        min: minStr ? parseInt(minStr, 10) : null,
        max: maxStr ? parseInt(maxStr, 10) : null,
      };
    }
  }

  return { min: null, max: null };
}

/**
 * 计算项目的相关性评分
 * @param item Zotero项目
 * @param params 搜索参数
 * @returns 相关性评分和匹配字段
 */
function calculateRelevanceScore(
  item: Zotero.Item,
  params: SearchParams,
): { score: number; matchedFields: string[] } {
  let score = 0;
  const matchedFields: string[] = [];
  const boostFields = params.boostFields?.split(",").map((f) => f.trim()) || [];

  // 基础字段权重
  const fieldWeights: Record<string, number> = {
    title: 3.0,
    creator: 2.0,
    abstractNote: 1.5,
    publicationTitle: 1.2,
    tags: 1.0,
    extra: 0.5,
  };

  // 应用提升权重
  boostFields.forEach((field) => {
    if (fieldWeights[field]) {
      fieldWeights[field] *= 2;
    }
  });

  // 检查各字段匹配情况
  if (params.q) {
    const query = params.q;
    Object.entries(fieldWeights).forEach(([field, weight]) => {
      let fieldValue: string = "";

      if (field === "creator") {
        fieldValue = item
          .getCreators()
          .map((c) => `${c.firstName} ${c.lastName}`)
          .join(" ");
      } else if (field === "tags") {
        fieldValue = item
          .getTags()
          .map((t) => t.tag)
          .join(" ");
      } else {
        try {
          fieldValue = item.getField(field as any) || "";
        } catch {
          fieldValue = "";
        }
      }

      const quality = matchQuality(fieldValue, query);
      if (quality > 0) {
        score += weight * quality;
        matchedFields.push(field);
      }
    });
  }

  // 特定字段匹配加分
  if (
    params.title &&
    item.getField("title")?.toLowerCase().includes(params.title.toLowerCase())
  ) {
    score += fieldWeights.title || 3.0;
    if (!matchedFields.includes("title")) matchedFields.push("title");
  }

  if (params.creator) {
    const creators = item
      .getCreators()
      .map((c) => `${c.firstName} ${c.lastName}`.toLowerCase());
    if (creators.some((c) => c.includes(params.creator!.toLowerCase()))) {
      score += fieldWeights.creator || 2.0;
      if (!matchedFields.includes("creator")) matchedFields.push("creator");
    }
  }

  return { score, matchedFields };
}

/**
 * 应用高级过滤条件到项目列表
 * @param items 项目列表
 * @param params 搜索参数
 * @returns 过滤后的项目列表
 */
function applyAdvancedFilters(
  items: Zotero.Item[],
  params: SearchParams,
): Zotero.Item[] {
  const years = params.yearRange ? parseYearRange(params.yearRange) : null;
  const matcher = (operator: string | undefined, value: string | undefined) =>
    operator && value ? buildFieldMatcher(operator, value) : null;
  const titleMatches = matcher(params.titleOperator, params.title);
  const creatorMatches = matcher(params.creatorOperator, params.creator);
  const abstractMatches = matcher(params.abstractOperator, params.abstractText);
  const publicationMatches = matcher(
    params.publicationTitleOperator,
    params.publicationTitle,
  );

  return items.filter((item) => {
    // 年份过滤："year" 对专利、案例等也返回对应日期字段的年份
    if (years && !isYearInRange(item.getField("year" as any), years)) return false;

    // 添加日期范围过滤
    if (params.dateAddedRange) {
      const { start, end } = parseDateRange(params.dateAddedRange);
      if (start || end) {
        const dateAdded = new Date(item.dateAdded);
        if (start && dateAdded < start) return false;
        if (end && dateAdded > end) return false;
      }
    }

    // 修改日期范围过滤
    if (params.dateModifiedRange) {
      const { start, end } = parseDateRange(params.dateModifiedRange);
      if (start || end) {
        const dateModified = new Date(item.dateModified);
        if (start && dateModified < start) return false;
        if (end && dateModified > end) return false;
      }
    }

    // 页数范围过滤
    if (params.numPagesRange) {
      const { min, max } = parseNumberRange(params.numPagesRange);
      if (min || max) {
        const numPages = parseInt(item.getField("numPages") || "0", 10);
        if (min && numPages < min) return false;
        if (max && numPages > max) return false;
      }
    }

    // 高级字段匹配
    if (titleMatches && !titleMatches(item.getField("title"))) return false;
    if (creatorMatches) {
      // 逐个作者匹配，使 exact / startsWith 对每位作者都有意义
      const names = item
        .getCreators()
        .flatMap((c) => [`${c.firstName || ""} ${c.lastName || ""}`.trim(), c.lastName || ""]);
      if (!names.some((name) => creatorMatches(name))) return false;
    }
    if (abstractMatches && !abstractMatches(item.getField("abstractNote"))) return false;
    if (publicationMatches && !publicationMatches(item.getField("publicationTitle"))) return false;

    // 其他字段精确匹配
    const exactMatchFields = ["language", "rights", "url", "extra"];
    for (const field of exactMatchFields) {
      const paramValue = params[field as keyof SearchParams];
      if (paramValue && typeof paramValue === "string") {
        const fieldValue = item.getField(field as any) || "";
        if (!fieldValue.toLowerCase().includes(paramValue.toLowerCase())) {
          return false;
        }
      }
    }

    return true;
  });
}

/**
 * 处理搜索引擎请求
 * @param params 搜索参数
 */
export async function handleSearchRequest(
  params: SearchParams,
): Promise<Record<string, any>> {
  Zotero.debug(
    `[MCP Search] Received search params: ${JSON.stringify(params)}`,
  );
  const startTime = Date.now();

  // --- 1. 参数处理和验证 ---
  const libraryID = params.libraryID ?? Zotero.Libraries.userLibraryID;
  const limit = Math.min(parseInt(params.limit || "100", 10), 500);
  const offset = parseInt(params.offset || "0", 10);
  const sort = params.sort || "dateAdded";
  // 标题和作者默认按字母顺序，其余默认从新到旧
  const direction = (
    params.direction || (["title", "creator"].includes(sort) ? "asc" : "desc")
  ).toLowerCase();

  if (!SUPPORTED_SORT_FIELDS.includes(sort)) {
    throw new MCPError(
      400,
      `Unsupported sort field: ${sort}. Supported fields are: ${SUPPORTED_SORT_FIELDS.join(", ")}`,
    );
  }
  if (!["asc", "desc"].includes(direction)) {
    throw new MCPError(
      400,
      `Unsupported sort direction: ${direction}. Use 'asc' or 'desc'.`,
    );
  }

  // --- 2. 精确 Key 查找 (优先) ---
  if (params.key) {
    const item = await Zotero.Items.getByLibraryAndKeyAsync(
      libraryID,
      params.key,
    );
    return {
      query: params,
      pagination: { limit: 1, offset: 0, total: item ? 1 : 0, hasMore: false },
      searchTime: `${Date.now() - startTime}ms`,
      results: item ? [await formatItem(item)] : [],
    };
  }

  // --- 3. 校验参数，避免无效参数被忽略后返回整个文库 ---
  if (params.yearRange) parseYearRange(params.yearRange);
  if (params.titleOperator && params.title) {
    buildFieldMatcher(params.titleOperator, params.title);
  }
  const fulltextPattern = params.fulltext?.trim()
    ? buildFulltextPattern(params.fulltext, params.fulltextOperator || "contains")
    : null;
  const standaloneFilesOnly = params.itemType === "attachment";

  // --- 4. 构建 Zotero 搜索条件 (除标签外) ---
  const s = new Zotero.Search();
  (s as any).libraryID = libraryID;

  // 普通搜索条件
  if (params.q && !standaloneFilesOnly) {
    s.addCondition("quicksearch-everything", "contains", params.q);
  }

  const fieldMappings: { [key in keyof SearchParams]?: string } = {
    title: "title",
    creator: "creator",
    year: "date",
    itemType: "itemType",
    doi: "DOI",
    isbn: "ISBN",
  };

  // 向后兼容：如果提供了旧的 `tag` 参数且没有新的 `tags` 参数，则使用 Zotero 的原生标签搜索
  if (params.tag && !params.tags) {
    fieldMappings.tag = "tag";
  }

  for (const [paramKey, conditionKey] of Object.entries(fieldMappings)) {
    const value = params[paramKey as keyof SearchParams];
    // 正则只能在内存中匹配；作为字面文本加入条件会找不到任何结果
    if (paramKey === "title" && params.titleOperator === "regex") continue;
    if (value) {
      const operator = ["year", "itemType"].includes(paramKey)
        ? "is"
        : "contains";
      s.addCondition(conditionKey, operator, value as string);
    }
  }

  if (params.collection) {
    const collection = await Zotero.Collections.getByLibraryAndKeyAsync(
      libraryID,
      params.collection,
    );
    if (collection) {
      s.addCondition("collection", "is", collection.id);
    } else {
      return {
        // 无效 collection，返回空结果
        query: params,
        pagination: { limit, offset, total: 0, hasMore: false },
        searchTime: `${Date.now() - startTime}ms`,
        results: [],
      };
    }
  }

  if (params.hasAttachment)
    s.addCondition("attachment", "is", params.hasAttachment);
  if (params.hasNote) s.addCondition("note", "is", params.hasNote);
  // 全文搜索也返回匹配的独立附件和独立笔记
  const includeFiles =
    params.includeAttachments === "true" || standaloneFilesOnly || !!fulltextPattern;
  const includeNotes =
    params.includeNotes === "true" || params.itemType === "note" || !!fulltextPattern;
  if (!includeFiles) s.addCondition("itemType", "isNot", "attachment");
  if (!includeNotes) s.addCondition("itemType", "isNot", "note");
  s.addCondition("itemType", "isNot", "annotation");

  // --- 4. 执行初步搜索 ---
  const initialItemIDs: number[] = await s.search();

  if (initialItemIDs.length === 0) {
    return {
      query: params,
      pagination: { limit, offset, total: 0, hasMore: false },
      searchTime: `${Date.now() - startTime}ms`,
      results: [],
    };
  }

  // --- 5. 判断是否需要内存过滤/排序 ---
  const queryTags = Array.isArray(params.tags)
    ? params.tags
    : params.tags
      ? [params.tags]
      : [];
  const matchedTagsStats: Record<string, number> = {};

  const advancedFilterKeys = [
    "yearRange", "dateAddedRange", "dateModifiedRange", "numPagesRange",
    "titleOperator", "creatorOperator", "abstractOperator",
    "publicationTitleOperator", "language", "rights", "url", "extra",
  ];
  const needsInMemoryFiltering =
    includeFiles ||
    includeNotes ||
    queryTags.length > 0 ||
    params.relevanceScoring === "true" ||
    sort === "relevance" ||
    Object.keys(params).some((key) => advancedFilterKeys.includes(key));

  const useRelevanceScoring =
    params.relevanceScoring === "true" || sort === "relevance";
  let scoredItems: ScoredItem[] = [];
  let items: Zotero.Item[];
  let fulltextHits: Map<any, ItemMatches> | null = null;
  let fulltextCoverage: any;

  const scoreItem = (item: Zotero.Item): ScoredItem => {
    const { score, matchedFields } = calculateRelevanceScore(item, params);
    // 全文匹配次数越多分越高，但不超过一次标题匹配
    const hits = fulltextHits?.get(item)?.count ?? 0;
    if (hits > 0) matchedFields.push("fulltext");
    return {
      item,
      relevanceScore: score + (hits > 0 ? Math.min(3, 1 + Math.log10(hits)) : 0),
      matchedFields,
    };
  };

  const sortsByTimestamp = sort === "dateAdded" || sort === "dateModified";
  const orderedIDs = await sortIDsByTimestamp(
    initialItemIDs,
    libraryID,
    sort === "dateModified" ? "dateModified" : "dateAdded",
    sortsByTimestamp ? direction : "desc",
  );

  if (!needsInMemoryFiltering) {
    // --- 快速路径：无需内存过滤，尽量在 ID 层面处理 ---
    // #105: 未在本会话中打开过的文库（feed/群组）需要显式加载条目数据，
    // 否则 getField() 会抛 UnloadedDataException；loadItems 会处理
    if (sortsByTimestamp) {
      items = await loadItems(orderedIDs.slice(offset, offset + limit));
    } else {
      items = await sortItemsWithYield(await loadItems(orderedIDs), sort, direction);
    }
  } else {
    // --- 慢路径：需要内存过滤，加载全部 ---
    items = await loadItems(orderedIDs);

    // 子附件和子笔记由父条目代表；itemType="note" 时列出全部笔记
    if (includeFiles || includeNotes) {
      items = items.filter(
        (item) =>
          !item.parentItemID || (params.itemType === "note" && item.isNote()),
      );
    }
    if (standaloneFilesOnly && params.q) {
      const matches = buildFieldMatcher("contains", params.q);
      items = items.filter(
        (item) => matches(item.getField("title")) || matches(item.attachmentFilename),
      );
    }

    // 标签过滤（改为 for 循环 + yield）
    if (queryTags.length > 0) {
      const tagMatch = params.tagMatch || "exact";
      const tagMode = params.tagMode || "any";

      const filteredItems: Zotero.Item[] = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const itemTags = item.getTags().map((t) => t.tag);
        const matchedTags: string[] = [];

        for (const queryTag of queryTags) {
          const isMatch = itemTags.some((itemTag) => {
            switch (tagMatch) {
              case "contains":
                return itemTag.toLowerCase().includes(queryTag.toLowerCase());
              case "startsWith":
                return itemTag.toLowerCase().startsWith(queryTag.toLowerCase());
              case "exact":
              default:
                return itemTag.toLowerCase() === queryTag.toLowerCase();
            }
          });
          if (isMatch) {
            matchedTags.push(queryTag);
          }
        }

        const uniqueMatched = [...new Set(matchedTags)];
        let shouldInclude = false;
        switch (tagMode) {
          case "all":
            shouldInclude = uniqueMatched.length === queryTags.length;
            break;
          case "none":
            shouldInclude = uniqueMatched.length === 0;
            break;
          case "any":
          default:
            shouldInclude = uniqueMatched.length > 0;
            break;
        }

        if (shouldInclude) {
          (item as any).matchedTags = uniqueMatched;
          filteredItems.push(item);
          uniqueMatched.forEach((tag) => {
            matchedTagsStats[tag] = (matchedTagsStats[tag] || 0) + 1;
          });
        }

        // 每 100 条让出主线程
        if (i > 0 && i % 100 === 0) {
          await new Promise(resolve => setTimeout(resolve, 0));
        }
      }
      items = filteredItems;
    }

    // 应用高级过滤条件
    if (Object.keys(params).some((key) => advancedFilterKeys.includes(key))) {
      items = applyAdvancedFilters(items, params);
    }

    // 全文搜索放在其他条件之后，只读取仍然符合条件的条目
    if (fulltextPattern) {
      const mode = params.fulltextMode || "both";
      const found = await new FulltextService().searchItems(items, fulltextPattern, {
        sources: mode === "both" ? ["attachment", "note"] : [mode],
        contextLength: 50,
      });
      fulltextHits = found.hits;
      fulltextCoverage = found.coverage;
      items = items.filter((item) => found.hits.has(item));
    }

    // --- 6. 相关性评分和排序 ---
    if (useRelevanceScoring) {
      if (sort === "relevance") {
        // 按相关性排序：对全部评分后排序
        scoredItems = items.map((item) => scoreItem(item));
        scoredItems.sort((a, b) => {
          return direction === "asc"
            ? a.relevanceScore - b.relevanceScore
            : b.relevanceScore - a.relevanceScore;
        });
        items = scoredItems.map((si) => si.item);
      } else {
        // 非相关性排序：先排序，评分延后到分页后再算
        if (!sortsByTimestamp) items = await sortItemsWithYield(items, sort, direction);
      }
    } else if (!sortsByTimestamp) {
      items = await sortItemsWithYield(items, sort, direction);
    }
  }

  // --- 7. 分页和格式化 ---
  // 快速路径中 items 可能已是分页后的结果，使用 initialItemIDs.length 作为总数
  const isFastPathPaginated = !needsInMemoryFiltering && sortsByTimestamp;
  const total = isFastPathPaginated ? initialItemIDs.length : items.length;
  const paginatedItems = isFastPathPaginated ? items : items.slice(offset, offset + limit);

  // 非相关性排序时只评当前页
  if (useRelevanceScoring && sort !== "relevance") {
    scoredItems = paginatedItems.map((item) => scoreItem(item));
  }
  // 预构建评分 Map，避免 O(n) find
  const scoreMap = useRelevanceScoring
    ? new Map(scoredItems.map((si) => [si.item.id, si]))
    : null;

  const results: Record<string, any>[] = [];
  for (let i = 0; i < paginatedItems.length; i++) {
    const item = paginatedItems[i];
    const formatted = formatItemBrief(item);

    // 添加附件信息（不含 filePath，避免同步文件 I/O）
    try {
      // 限制每个 item 最多 3 个附件；独立附件列出自身
      const attachmentIDs = item.isAttachment()
        ? [item.id]
        : item.isNote()
          ? []
          : item.getAttachments();
      const attachments = await loadItems(attachmentIDs.slice(0, 3));
      formatted.attachments = attachments.map((attachment: any) => ({
        key: attachment.key,
        filename: attachment.attachmentFilename || '',
        contentType: attachment.attachmentContentType || '',
        linkMode: attachment.attachmentLinkMode,
        ...(standaloneFilesOnly ? { filePath: attachment.getFilePath() || '' } : {}),
      }));
      if (attachmentIDs.length > 3) {
        formatted.attachmentsTruncated = true;
        formatted.totalAttachments = attachmentIDs.length;
      }
    } catch (error) {
      ztoolkit.log(`[SearchEngine] Error getting attachments for item ${item.key}: ${error}`, "warn");
      formatted.attachments = [];
    }

    // 添加标签匹配信息
    if ((item as any).matchedTags) {
      formatted.matchedTags = (item as any).matchedTags;
    }

    // 添加相关性评分信息
    const scoredItem = scoreMap?.get(item.id);
    if (scoredItem) {
      formatted.relevanceScore = Math.round(scoredItem.relevanceScore * 100) / 100;
      formatted.matchedFields = scoredItem.matchedFields;
    }

    // 添加全文搜索匹配详情
    const found = fulltextHits?.get(item);
    if (found) {
      formatted.fulltextMatch = {
        query: params.fulltext,
        mode: params.fulltextMode || "both",
        totalMatches: found.count,
        matches: found.matches.slice(0, 3).map((match) => ({
          type: match.type,
          key: match.attachmentKey ?? match.noteKey,
          filename: match.filename,
          ...(match.page ? { page: match.page } : {}),
          snippet: match.context,
        })),
      };
    }

    results.push(formatted);

    // 每 5 个 item 让出主线程，避免 UI 冻结
    if (i > 0 && i % 5 === 0) {
      await new Promise(resolve => setTimeout(resolve, 0));
    }
  }

  // --- 8. 返回最终结果 ---
  const response: Record<string, any> = {
    query: params,
    pagination: {
      limit,
      offset,
      total,
      hasMore: offset + limit < total,
    },
    searchTime: `${Date.now() - startTime}ms`,
    results,
  };

  if (fulltextCoverage && (!fulltextCoverage.complete || fulltextCoverage.incompleteAttachments)) {
    response.fulltextCoverage = {
      ...fulltextCoverage,
      ...(!fulltextCoverage.complete && {
        message: `Time limit reached after ${fulltextCoverage.searchedTo} of ${fulltextCoverage.totalItems} items. Narrow the search with other filters, or use search_fulltext, which can continue.`,
      }),
    };
  }

  // 添加标签统计信息
  if (Object.keys(matchedTagsStats).length > 0) {
    response.matchedTags = matchedTagsStats;
  }

  // 添加高级搜索统计信息
  if (useRelevanceScoring) {
    response.relevanceStats = {
      averageScore:
        scoredItems.length > 0
          ? scoredItems.reduce((sum, item) => sum + item.relevanceScore, 0) /
            scoredItems.length
          : 0,
      maxScore:
        scoredItems.length > 0
          ? Math.max(...scoredItems.map((item) => item.relevanceScore))
          : 0,
      minScore:
        scoredItems.length > 0
          ? Math.min(...scoredItems.map((item) => item.relevanceScore))
          : 0,
    };
  }

  // 添加搜索类型信息
  const searchFeatures: string[] = [];
  if (fulltextPattern) searchFeatures.push("fulltext");
  if (queryTags.length > 0) searchFeatures.push("tags");
  if (params.yearRange) searchFeatures.push("dateRange");
  if (
    params.titleOperator ||
    params.creatorOperator ||
    params.abstractOperator
  ) {
    searchFeatures.push("advancedOperators");
  }
  if (useRelevanceScoring) searchFeatures.push("relevanceScoring");
  if (standaloneFilesOnly) searchFeatures.push("standalone_attachments");

  response.searchFeatures = searchFeatures;
  response.version = "2.0"; // 标记为增强版搜索引擎

  return response;
}
