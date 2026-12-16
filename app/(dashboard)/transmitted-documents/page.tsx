import { Navigate, useLocation } from "react-router-dom";

/**
 * The documents list used to live here. Links to it are still out there, for
 * example in bookmarks, so they are sent on to /documents.
 */
export default function TransmittedDocumentsRedirect() {
  const { search, hash } = useLocation();
  return <Navigate to={`/documents${search}${hash}`} replace />;
}
