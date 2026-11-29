import { DEFAULT_ROLE_ACCOUNTS, isInventoryRole } from "@pi/domain";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toastErr, toastOk } from "../../components/ui";
import { get, put } from "../../lib/api";

type AccountName = { code: string; name: string };
export type PostingAccount = AccountName & { id: number; type: string; isHeader: boolean; isActive: boolean };
type Account = PostingAccount & { parentId: number | null };
type Rule = { role: string; label: string; account: AccountName & { id: number } };

export const formatAccount = ({ code, name }: AccountName) => `${code} ${name}`;

export function postingAccountOptions(accounts: PostingAccount[], role?: string) {
  return accounts
    .filter((account) => !account.isHeader && account.isActive)
    .filter((account) => !role || (isInventoryRole(role) ? account.type === "ASSET" : account.code !== DEFAULT_ROLE_ACCOUNTS.inventoryOnHand))
    .map((account) => ({ value: String(account.id), label: formatAccount(account) }));
}

const repointKey = ["repoint-posting-rule"];

export function useAccountAssignments() {
  const queryClient = useQueryClient();
  const accounts = useQuery({ queryKey: ["accounts"], queryFn: () => get<Account[]>("/accounts") });
  const rules = useQuery({ queryKey: ["posting-rules"], queryFn: () => get<Rule[]>("/posting-rules") });
  const saving = useIsMutating({ mutationKey: repointKey }) > 0;
  const { mutate } = useMutation({
    mutationKey: repointKey,
    mutationFn: ({ role, accountId }: { role: string; accountId: number }) => put(`/posting-rules/${role}`, { accountId }),
    onSuccess: async () => {
      toastOk("Saved — new entries use it; past entries keep their account");
      await queryClient.invalidateQueries();
    },
    onError: toastErr,
  });
  const repoint = (role: string, accountId: string | null) => {
    if (accountId && !queryClient.isMutating({ mutationKey: repointKey })) {
      mutate({ role, accountId: Number(accountId) });
    }
  };

  return { accounts, rules, repoint, saving };
}
