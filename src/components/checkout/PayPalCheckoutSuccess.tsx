"use client";

import { useEffect } from "react";
import { useCart, type CartItem } from "@/components/providers/CartProvider";
import { useGuestOrders } from "@/components/providers/GuestOrdersProvider";

const CART_SNAPSHOT_KEY = "veritygear-paypal-cart";

function cartSnapshot(orderCode: string, items: CartItem[]) {
  return JSON.stringify({ orderCode, items: items.map(({ slug, qty }) => ({ slug, qty })) });
}

export function rememberPayPalCart(orderCode: string, items: CartItem[]) {
  try {
    sessionStorage.setItem(CART_SNAPSHOT_KEY, cartSnapshot(orderCode, items));
  } catch {
    // Payment can still continue if browser storage is unavailable.
  }
}

export function PayPalCheckoutSuccess({ orderCode, guestToken }: { orderCode: string; guestToken?: string }) {
  const { items, clear } = useCart();
  const { addOrder } = useGuestOrders();

  useEffect(() => {
    if (guestToken) addOrder(orderCode, guestToken);
  }, [addOrder, guestToken, orderCode]);

  useEffect(() => {
    if (items.length === 0) return;
    try {
      if (sessionStorage.getItem(CART_SNAPSHOT_KEY) === cartSnapshot(orderCode, items)) {
        sessionStorage.removeItem(CART_SNAPSHOT_KEY);
        clear();
      }
    } catch {
      // Checkout can complete if browser storage is unavailable.
    }
  }, [clear, items, orderCode]);

  return null;
}
