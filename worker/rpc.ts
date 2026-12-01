// Names and casts are fixed here. Only parameter values come from the client.
const expense = 'p_expense_id:uuid p_amount:numeric p_category_id:uuid p_date:date p_timestamp:bigint p_note:text';
const v2 = expense + ' p_suggestion_context:jsonb';
const v3 = expense + ' p_suggestion_proposal_id:uuid';

export const rpc: Readonly<Record<string, { args: string; rows?: true; read?: true }>> = {
  bootstrap_user_data: { args: '', rows: true },
  restore_starter_categories: { args: '' },
  initialize_category_suggestions_v2: { args: '' },
  reset_category_suggestions_v2: { args: '' },
  get_category_suggestion_status_v3: { args: '', read: true },
  initialize_category_suggestions_v3: { args: '' },
  reset_category_suggestions_v3: { args: '' },
  get_category_suggestion_v3: { args: 'p_note:text' },
  get_category_suggestion_evidence_v2: { args: 'p_signal_keys:text[]', rows: true, read: true },
  merge_category: { args: 'p_source_id:uuid p_target_id:uuid', rows: true },
  search_expenses: { args: 'p_query:text p_amount:numeric p_limit:integer p_offset:integer', rows: true, read: true },
  save_expense_v2: { args: v2, rows: true },
  save_expenses_v2: { args: 'p_expenses:jsonb', rows: true },
  save_expense_v3: { args: v3, rows: true },
  save_expenses_v3: { args: 'p_expenses:jsonb', rows: true },
  sync_offline_expense_draft: { args: expense },
  sync_offline_expense_draft_v2: { args: v2 },
  sync_offline_expense_draft_v3: { args: v3 },
  discard_offline_expense_draft: { args: 'p_expense_id:uuid' },
  update_monthly_budget: { args: 'p_monthly_budget:numeric', rows: true },
  update_default_expense_category: { args: 'p_category_id:uuid', rows: true },
  get_expense_report_summary_v2: { args: 'p_filter:jsonb p_time_bucket:text', read: true },
  get_expense_report_page_v2: { args: 'p_filter:jsonb p_sort:text p_page:integer p_page_size:integer', read: true },
  get_expense_comparison_summary_v2: { args: 'p_current_filter:jsonb p_comparison_filter:jsonb', read: true },
  get_category_usage: { args: '', rows: true, read: true },
  preview_expense_import: { args: 'p_content_hash:text p_rows:jsonb', read: true },
  commit_expense_import: { args: 'p_operation_id:uuid p_content_hash:text p_file_name:text p_rows:jsonb p_resolution:text' },
};
