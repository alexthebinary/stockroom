import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toastErr, toastOk } from "../../components/ui";
import { get, put } from "../../lib/api";

type AccountName = { code: string; name: string };
type Account = AccountName & { id: number; type: string; isHeader: boolean; isActive: boolean; parentId: number | null };
type Rule = { role: string; label: string; locked: boolean; account: AccountName & { id: number } };

export const LOCKED_INVENTORY_NOTE = "Inventory always posts to 1200 Inventory Asset (locked): the books check compares it to the stock records.";
export const formatAccount = ({ code, name }: AccountName) => `${code} ${name}`;

const repointKey = ["repoint-posting-rule"];

export function useAccountAssignments() {
  const queryClient = useQueryClient();
  const accounts = useQuery({ queryKey: ["accounts"], queryFn: () => get<Account[]>("/accounts") });
  const rules = useQuery({ queryKey: ["posting-rules"], queryFn: () => get<Rule[]>("/posting-rules") });
  const usable = (accounts.data ?? [])
    .filter((account) => !account.isHeader && account.isActive)
    .map((account) => ({ value: String(account.id), label: formatAccount(account) }));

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

  return { accounts, rules, usable, repoint, saving };
}
