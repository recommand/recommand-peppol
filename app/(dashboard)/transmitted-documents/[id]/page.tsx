import { Navigate, useLocation, useParams } from "react-router-dom";

/**
 * Documents used to live here. Links to them are still out there, for example
 * in notification emails already sent, so they are sent on to /documents.
 */
export default function TransmittedDocumentRedirect() {
  const { id } = useParams();
  const { search, hash } = useLocation();
  return <Navigate to={`/documents/${id ?? ""}${search}${hash}`} replace />;
}
