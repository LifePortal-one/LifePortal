import type { IsoDate } from './common';

/**
 * LP-143: `GET /widgets/today`, what the phone's home-screen and lock-screen widgets show. The app
 * fetches it and hands it to the native widget (App Group on iOS, preferences on Android); the
 * widget never calls the API itself. Each part is absent when its module is off.
 */
export interface WidgetSnapshot {
  /** The diary day it describes (the person's day, with `dayStartHour`). */
  day: IsoDate;
  /** A meal logged before this hour belongs to the previous day; the widget rolls over with it. */
  dayStartHour: number;
  food?: {
    eatenKcal: number;
    targetKcal?: number;
    proteinEatenG: number;
    proteinTargetG?: number;
    carbEatenG: number;
    carbTargetG?: number;
    fatEatenG: number;
    fatTargetG?: number;
    /** Days in a row with something logged, up to today (or yesterday while today is empty). */
    loggingStreakDays: number;
    loggedToday: boolean;
    /**
     * One-tap logging from the widget: the foods most logged at each meal in the last 30 days,
     * at most three, with the amount last logged. The widget picks the meal by the time of day.
     */
    quickLog: Partial<Record<'breakfast' | 'lunch' | 'dinner' | 'snack', WidgetQuickFood[]>>;
  };
  training?: {
    workoutsThisWeek: number;
    /** Weeks in a row with a workout. */
    streakWeeks: number;
    /** A workout is open now. */
    inProgress: boolean;
    /**
     * `due` (LP-476, LP-480): the day from which the next workout is shown in place of the record
     * (`nextWorkoutDue`). `trainingDays`: the plan's weekdays, so a widget drawing later days without
     * a new snapshot shows it on training days only.
     */
    next?: { planId: string; planWorkoutId: string; planName: string; workoutName: string; due?: string; trainingDays?: number[] };
    /** Home's Training card as the app draws it: "this week", its figures and the record line. */
    card: { subtitle?: string; stats: { label: string; value: string; tone?: string }[] };
  };
}

export interface WidgetQuickFood {
  foodId: string;
  name: string;
  amount: number;
  unit: 'g' | 'ml';
  energyKcal: number;
  proteinMg: number;
  carbMg: number;
  fatMg: number;
}

/**
 * Colours the widgets use, from the theme on screen (`r g b` as the theme stores them), so they
 * match the app. Sent by the app with the snapshot, never by the API.
 */
export interface WidgetColours {
  accent: string;
  kcal: string;
  protein: string;
  carb: string;
  fat: string;
  /** The Food and Training cards' own hues, for their icon tiles and buttons. */
  food: string;
  training: string;
  danger: string;
}
