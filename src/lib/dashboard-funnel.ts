/** "Geral" on the dashboard's funnel picker (in the URL and in the cookie): every funnel. */
export const ALL_FUNNELS = "all";

/**
 * The dashboard's last funnel, per browser (path=/, like `crm_pipeline` on the board), read by the page when the URL
 * has no ?funnel=. Only ever a request: the server resolves it among this company's funnels (resolveDashboardFunnel).
 */
export const DASHBOARD_FUNNEL_COOKIE = "dashboard_funnel";
