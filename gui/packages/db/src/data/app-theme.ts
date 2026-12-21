import { eq } from "drizzle-orm";
import {
  defaultAppFont,
  defaultAppTheme,
  defaultFaviconColor,
  type AppFontId,
  type FaviconColorPreference,
} from "@cloudroom/domain";
import type { DbConnection } from "../connection.js";
import { appTheme } from "../schema.js";

const APP_THEME_ROW_ID = "current";

export function getStoredThemeId(db: DbConnection): string {
  const row = db
    .select({ themeId: appTheme.themeId })
    .from(appTheme)
    .where(eq(appTheme.id, APP_THEME_ROW_ID))
    .get();

  return row?.themeId ?? defaultAppTheme.themeId;
}

export function getStoredFaviconColor(db: DbConnection): FaviconColorPreference {
  const row = db
    .select({ faviconColor: appTheme.faviconColor })
    .from(appTheme)
    .where(eq(appTheme.id, APP_THEME_ROW_ID))
    .get();

  return row?.faviconColor ?? defaultFaviconColor;
}

export function getStoredFont(db: DbConnection): AppFontId {
  const row = db
    .select({ font: appTheme.font })
    .from(appTheme)
    .where(eq(appTheme.id, APP_THEME_ROW_ID))
    .get();

  return row?.font ?? defaultAppFont;
}

export function setStoredAppearance(
  db: DbConnection,
  appearance: {
    themeId: string;
    faviconColor: FaviconColorPreference;
    font: AppFontId;
  },
): void {
  const updatedAt = Date.now();
  const { themeId, faviconColor, font } = appearance;
  db.insert(appTheme)
    .values({ id: APP_THEME_ROW_ID, themeId, faviconColor, font, updatedAt })
    .onConflictDoUpdate({
      target: appTheme.id,
      set: { themeId, faviconColor, font, updatedAt },
    })
    .run();
}
