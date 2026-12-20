import ActivityKit
import AppIntents
import Foundation
import SwiftUI
import WidgetKit

/// LP-143: what the home-screen and lock-screen widgets show. The web app reads it from the API
/// (`GET /widgets/today`) and hands it over through `LpWidgetsPlugin`; it is kept in the App Group
/// both the app and the LiveWorkout extension can read. The widgets never call the API, and signing
/// out clears it. Member of both targets.
struct LpWidgetSnapshot: Codable, Equatable {
    struct QuickFood: Codable, Equatable, Hashable {
        var foodId: String
        var name: String
        var amount: Int
        var unit: String
        var energyKcal: Int
        var proteinMg: Int
        var carbMg: Int
        var fatMg: Int
    }
    struct Food: Codable, Equatable {
        var eatenKcal: Int
        var targetKcal: Int?
        var proteinEatenG: Int
        var proteinTargetG: Int?
        var carbEatenG: Int?
        var carbTargetG: Int?
        var fatEatenG: Int?
        var fatTargetG: Int?
        var loggingStreakDays: Int
        var loggedToday: Bool
        var quickLog: [String: [QuickFood]]?
    }
    struct Next: Codable, Equatable {
        var planId: String?
        var planWorkoutId: String?
        var planName: String
        var workoutName: String
        /// LP-476, LP-480: the day from which the next workout shows in place of the record (`yyyy-MM-dd`).
        var due: String?
        /// LP-480: the plan's ISO weekdays (1 Monday … 7 Sunday), when it has them.
        var trainingDays: [Int]?
    }
    /// Home's Training card, as the app draws it.
    struct Card: Codable, Equatable {
        struct Stat: Codable, Equatable {
            var label: String
            var value: String
            var tone: String?
        }
        var subtitle: String?
        var stats: [Stat]
    }
    struct Training: Codable, Equatable {
        var workoutsThisWeek: Int
        var streakWeeks: Int
        var inProgress: Bool
        var next: Next?
        var card: Card?
    }
    /// The theme on screen in the app, each `r g b`.
    struct Colours: Codable, Equatable {
        var accent: String
        var kcal: String
        var protein: String
        var carb: String
        var fat: String
        var food: String?
        var training: String?
        var danger: String?
    }
    var day: String
    var dayStartHour: Int
    var food: Food?
    var training: Training?
    var colours: Colours?

    /// For the widget gallery and placeholders: never anyone's real numbers.
    static let sample = LpWidgetSnapshot(
        day: "",
        dayStartHour: 4,
        food: Food(
            eatenKcal: 1240, targetKcal: 2100, proteinEatenG: 92, proteinTargetG: 150, carbEatenG: 130, carbTargetG: 220,
            fatEatenG: 41, fatTargetG: 70, loggingStreakDays: 12, loggedToday: true,
            quickLog: ["breakfast": [QuickFood(foodId: "", name: "Oats", amount: 80, unit: "g", energyKcal: 300, proteinMg: 10_000, carbMg: 48_000, fatMg: 6_000)]]
        ),
        training: Training(workoutsThisWeek: 2, streakWeeks: 5, inProgress: false, next: Next(planId: nil, planWorkoutId: nil, planName: "Upper / lower", workoutName: "Upper A"))
    )
}

/// LP-143: the open workout as the widgets draw it, written by the app whenever the page or a
/// button changes it (`LiveWorkoutBridge`). Gone when the workout closes.
struct LpWidgetWorkout: Codable, Equatable {
    var sessionId: String
    var title: String
    var startedAt: Date
    var paused: Bool
    var elapsedSeconds: Int?
    var exercise: String?
    var setLabel: String?
    var setDetail: String?
    var restEndsAt: Date?
    var restStartedAt: Date?
    /// Set done can be pressed (the next set is planned).
    var canLogSet: Bool
    /// The next set can take − / + on its weight, and on its reps.
    var weightAdjustable: Bool
    var repsAdjustable: Bool
    /// The next set's weight ("85 kg") and reps ("9"), for the widget's steppers.
    var weightText: String? = nil
    var repsText: String? = nil

    func resting(at now: Date = Date()) -> Bool {
        guard let end = restEndsAt, !paused else { return false }
        return end > now
    }
}

enum LpWidgetStore {
    static let group = "group.one.lifeportal.app"
    private static let key = "lp.widgets.snapshot"
    private static let workoutKey = "lp.widgets.workout"
    private static var defaults: UserDefaults? { UserDefaults(suiteName: group) }

    static func read() -> LpWidgetSnapshot? {
        guard let data = defaults?.data(forKey: key) else { return nil }
        return try? JSONDecoder().decode(LpWidgetSnapshot.self, from: data)
    }

    /// True when something changed, so the widgets are only reloaded then (iOS rations reloads).
    @discardableResult
    static func write(_ snapshot: LpWidgetSnapshot) -> Bool {
        guard snapshot != read(), let data = try? JSONEncoder().encode(snapshot) else { return false }
        defaults?.set(data, forKey: key)
        return true
    }

    static func readWorkout() -> LpWidgetWorkout? {
        guard let data = defaults?.data(forKey: workoutKey) else { return nil }
        return try? JSONDecoder().decode(LpWidgetWorkout.self, from: data)
    }

    /// Writes the workout (nil: none open) and redraws the widgets when it changed.
    static func writeWorkout(_ workout: LpWidgetWorkout?) {
        guard workout != readWorkout() else { return }
        if let workout, let data = try? JSONEncoder().encode(workout) {
            defaults?.set(data, forKey: workoutKey)
        } else {
            defaults?.removeObject(forKey: workoutKey)
        }
        WidgetCenter.shared.reloadAllTimelines()
    }

    static func clear() {
        defaults?.removeObject(forKey: key)
        defaults?.removeObject(forKey: workoutKey)
    }

    /// The diary day at `date`: before `dayStartHour` it is still the day before, as in the app.
    static func diaryDay(_ date: Date, dayStartHour: Int) -> String {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = .current
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: date.addingTimeInterval(-Double(dayStartHour) * 3600))
    }

    /// The next moment the diary day changes after `date`.
    static func nextRollover(after date: Date, dayStartHour: Int) -> Date {
        let calendar = Calendar.current
        let today = calendar.date(bySettingHour: dayStartHour, minute: 0, second: 0, of: date) ?? date
        return today > date ? today : (calendar.date(byAdding: .day, value: 1, to: today) ?? date.addingTimeInterval(86_400))
    }

    /// The meal at `date`, as the app picks it (`defaultSlot` in the domain library).
    static func slot(at date: Date) -> String {
        let parts = Calendar.current.dateComponents([.hour, .minute], from: date)
        let minutes = (parts.hour ?? 0) * 60 + (parts.minute ?? 0)
        if minutes < 10 * 60 + 30 { return "breakfast" }
        if minutes < 15 * 60 + 30 { return "lunch" }
        if minutes < 17 * 60 { return "snack" }
        if minutes < 21 * 60 + 30 { return "dinner" }
        return "snack"
    }

    /// A food logged from the widget shows in its numbers at once; the app's next refresh replaces them.
    static func addLogged(_ food: LpWidgetSnapshot.QuickFood, at date: Date) {
        guard var snapshot = read(), var today = snapshot.food else { return }
        let day = diaryDay(date, dayStartHour: snapshot.dayStartHour)
        if day != snapshot.day {
            // The first log of a new day: start it from nothing.
            let yesterday = diaryDay(date.addingTimeInterval(-86_400), dayStartHour: snapshot.dayStartHour)
            let streak = snapshot.day == yesterday && today.loggedToday ? today.loggingStreakDays : 0
            today = .init(eatenKcal: 0, targetKcal: today.targetKcal, proteinEatenG: 0, proteinTargetG: today.proteinTargetG, carbEatenG: 0, carbTargetG: today.carbTargetG, fatEatenG: 0, fatTargetG: today.fatTargetG, loggingStreakDays: streak, loggedToday: false, quickLog: today.quickLog)
            snapshot.day = day
        }
        today.eatenKcal += food.energyKcal
        today.proteinEatenG += Int((Double(food.proteinMg) / 1000).rounded())
        today.carbEatenG = (today.carbEatenG ?? 0) + Int((Double(food.carbMg) / 1000).rounded())
        today.fatEatenG = (today.fatEatenG ?? 0) + Int((Double(food.fatMg) / 1000).rounded())
        if !today.loggedToday {
            today.loggedToday = true
            today.loggingStreakDays += 1
        }
        snapshot.food = today
        write(snapshot)
    }
}

extension Color {
    /// A theme colour as the app stores it ("59 187 248"), or `fallback`.
    init(lpRGB text: String?, fallback: Color) {
        let parts = (text ?? "").split(separator: " ").compactMap { Double($0) }
        if parts.count == 3 {
            self = Color(red: parts[0] / 255, green: parts[1] / 255, blue: parts[2] / 255)
        } else {
            self = fallback
        }
    }
}

/// The buttons' work happens in the app (`AppDelegate` sets these), never in the widget, which has
/// no key and no network of its own.
enum LpWidgetActions {
    static var quickLog: ((LpWidgetSnapshot.QuickFood, String) async -> Void)?
    static var open: ((String) async -> Void)?
}

/// LP-143: one tap on a food in the widget logs it at the meal the widget shows. A Live Activity
/// intent so that it runs in the app's process, which holds the key that may send it.
@available(iOS 17.0, *)
struct LpQuickLogIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Log a food"
    static var isDiscoverable: Bool = false

    @Parameter(title: "Food") var foodId: String
    @Parameter(title: "Name") var name: String
    @Parameter(title: "Amount") var amount: Int
    @Parameter(title: "Unit") var unit: String
    @Parameter(title: "Meal") var slot: String
    @Parameter(title: "kcal") var energyKcal: Int
    @Parameter(title: "Protein") var proteinMg: Int
    @Parameter(title: "Carbs") var carbMg: Int
    @Parameter(title: "Fat") var fatMg: Int

    init() {}

    init(food: LpWidgetSnapshot.QuickFood, slot: String) {
        foodId = food.foodId
        name = food.name
        amount = food.amount
        unit = food.unit
        self.slot = slot
        energyKcal = food.energyKcal
        proteinMg = food.proteinMg
        carbMg = food.carbMg
        fatMg = food.fatMg
    }

    func perform() async throws -> some IntentResult {
        let food = LpWidgetSnapshot.QuickFood(foodId: foodId, name: name, amount: amount, unit: unit, energyKcal: energyKcal, proteinMg: proteinMg, carbMg: carbMg, fatMg: fatMg)
        await LpWidgetActions.quickLog?(food, slot)
        return .result()
    }
}

/// LP-143: Start and + on a widget: opens the app at that screen (`lib/native-widgets.ts` hands
/// the path to the app's own link handling). Works in every widget size, where a link does not.
@available(iOS 17.0, *)
struct LpOpenIntent: AppIntent {
    static var title: LocalizedStringResource = "Open LifePortal"
    static var isDiscoverable: Bool = false
    static var openAppWhenRun: Bool = true

    @Parameter(title: "Path") var path: String

    init() {}

    init(path: String) {
        self.path = path
    }

    func perform() async throws -> some IntentResult {
        await LpWidgetActions.open?(path)
        return .result()
    }
}
