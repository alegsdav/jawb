"use client";

import { createContext, useContext } from "react";
import type { Account } from "@/lib/account";

const AccountContext = createContext<Account | null>(null);

export const useAccount = () => useContext(AccountContext);
export const AccountProvider = AccountContext.Provider;
