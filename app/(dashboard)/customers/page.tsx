import { RequirePermission } from "@core/components/no-access";
import { AddressBooksPage } from "@peppol/components/address-books";

export default function Page() {
  return (
    <RequirePermission permission={["exchange.customers.read", "exchange.suppliers.read"]}>
      <AddressBooksPage />
    </RequirePermission>
  );
}
