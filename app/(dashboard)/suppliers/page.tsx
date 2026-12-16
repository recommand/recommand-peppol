import { Navigate, useLocation } from "react-router-dom";

/**
 * Suppliers are a tab of the customers and suppliers page. Links to the old
 * suppliers page are sent on to that tab.
 */
export default function SuppliersRedirect() {
  const { search, hash } = useLocation();
  const params = new URLSearchParams(search);
  params.set("tab", "suppliers");
  return <Navigate to={`/customers?${params}${hash}`} replace />;
}
