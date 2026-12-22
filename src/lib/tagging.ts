import { sql, sqlUnseeded } from "./db";

export type TagMatch = {
  ruleId: string | null;
  botId: string | null;
  projectId: string | null;
  taxCategoryId: string | null;
  expenseAccountCode: string | null;
};

type RuleRow = {
  id: string;
  match_field: "merchant" | "card" | "source";
  match_value: string;
  bot_id: string | null;
  project_id: string | null;
  tax_category_id: string | null;
  expense_account_code: string | null;
  priority: number;
};

export async function applyTaggingRules(
  input: {
    merchantName?: string | null;
    cardId?: string | null;
    source?: string | null;
  },
  opts?: { unseeded?: boolean },
): Promise<TagMatch> {
  const run = opts?.unseeded ? sqlUnseeded : sql;
  const rules = await run<RuleRow>(
    `select id, match_field, match_value, bot_id, project_id, tax_category_id, expense_account_code, priority
       from tagging_rules
      where active = true
      order by priority asc, name asc`,
  );

  const merchant = (input.merchantName ?? "").toLowerCase();
  const cardId = input.cardId ?? "";
  const source = (input.source ?? "").toLowerCase();

  for (const rule of rules) {
    const needle = rule.match_value.toLowerCase();
    const hit =
      (rule.match_field === "merchant" && merchant.includes(needle)) ||
      (rule.match_field === "card" && cardId === rule.match_value) ||
      (rule.match_field === "source" && source === needle);
    if (hit) {
      return {
        ruleId: rule.id,
        botId: rule.bot_id,
        projectId: rule.project_id,
        taxCategoryId: rule.tax_category_id,
        expenseAccountCode: rule.expense_account_code,
      };
    }
  }

  return {
    ruleId: null,
    botId: null,
    projectId: null,
    taxCategoryId: null,
    expenseAccountCode: null,
  };
}

export function expenseAccountForTax(taxSlug: string | null | undefined, fallback = "5000"): string {
  if (taxSlug === "cloud-hosting" || taxSlug === "api-usage" || taxSlug === "software-subscriptions") {
    return "5100";
  }
  return fallback;
}
