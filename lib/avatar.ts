"use client";
import { useEffect, useState } from "react";
import { supabase } from "./supabase";
import type { ScholarSpec } from "@/components/Scholar";

export type Avatar = {
  style: ScholarSpec["style"];
  hair: string;
  coat: string;
  glasses: boolean;
  beard: boolean;
  prop: ScholarSpec["prop"] | "none";
};

export const HAIR_STYLES: { id: Avatar["style"]; label: string }[] = [
  { id: "short", label: "短髮" },
  { id: "side", label: "旁分" },
  { id: "curly", label: "捲髮" },
  { id: "bun", label: "包包頭" },
  { id: "bald", label: "地中海" },
];
export const HAIR_COLORS = ["#2b211b", "#5a3d2b", "#8a5a3b", "#c9a26b", "#e8e2d6", "#c0504d", "#4a6fa5"];
export const COAT_COLORS = ["#ef6f53", "#f6c1d0", "#ffd166", "#7fc8a9", "#6fa8dc", "#b39ddb", "#9ad0ec", "#e9b872"];
export const PROPS: { id: Avatar["prop"]; label: string }[] = [
  { id: "none", label: "不拿" },
  { id: "books", label: "書" },
  { id: "bulb", label: "燈泡" },
  { id: "heart", label: "愛心" },
  { id: "flower", label: "花" },
  { id: "trophy", label: "獎盃" },
  { id: "magnifier", label: "放大鏡" },
  { id: "palette", label: "調色盤" },
];

export const DEFAULT_AVATAR: Avatar = { style: "short", hair: "#2b211b", coat: "#ef6f53", glasses: false, beard: false, prop: "books" };

const KEY = "edpsy-avatar-v1";

export function avatarSpec(a: Avatar, name: string): ScholarSpec {
  return { name, hair: a.hair, style: a.style, glasses: a.glasses, beard: a.beard, prop: a.prop === "none" ? undefined : a.prop };
}

// 角色存在帳號（profiles.avatar），沒登入就存在這台裝置
export function useAvatar(userId?: string) {
  const [avatar, setAvatar] = useState<Avatar | null>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let local: Avatar | null = null;
    try {
      local = JSON.parse(localStorage.getItem(KEY) || "null");
    } catch {
      local = null;
    }
    if (!supabase || !userId) {
      setAvatar(local);
      setLoaded(true);
      return;
    }
    supabase
      .from("profiles")
      .select("avatar")
      .eq("id", userId)
      .single()
      .then(({ data }) => {
        setAvatar((data?.avatar as Avatar) || local);
        setLoaded(true);
      });
  }, [userId]);

  const save = async (a: Avatar) => {
    setAvatar(a);
    try {
      localStorage.setItem(KEY, JSON.stringify(a));
    } catch {
      /* ignore */
    }
    if (supabase && userId) await supabase.from("profiles").update({ avatar: a }).eq("id", userId);
  };
  return { avatar, loaded, save };
}
