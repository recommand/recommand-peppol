import { z } from "zod";
import {
  documentProfiles,
  type DocumentProfileId,
  type ProfileOperation,
} from "@peppol/utils/type-repository/document-profiles/catalogue";

export function profileSchema(operation: ProfileOperation) {
  const ids = documentProfiles
    .filter(({ capabilities }) =>
      Object.values(capabilities).some((ops) => ops.includes(operation)),
    )
    .map(({ id }) => id);
  return z.enum(ids as [DocumentProfileId, ...DocumentProfileId[]]);
}
