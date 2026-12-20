import SwiftUI
import WidgetKit

/// LP-143: the home-screen and lock-screen widgets, laid out like the app's Home cards.
///
/// - **Food**: the four rings (calories, protein, carbs, fat) in the theme's macro colours, + to
///   log in the app, and one-tap buttons for the foods most logged at this meal.
/// - **Training**: the next workout with Start; while a workout is open, the workout itself: the
///   set, − / + on its weight and reps, Set done, and the rest counting down with ±15 s.
///
/// They draw what the app last handed over (`LpWidgetStore`, `App/LpWidgetData.swift`) and never
/// call the API; the buttons run in the app (`LpQuickLogIntent`, `LiveWorkoutActionIntent`,
/// `LpOpenIntent`). Light and dark follow the phone; on the lock screen iOS tints them itself.

private let foodLink = URL(string: "https://lifeportal.one/nutrition")!
private let foodLogLink = URL(string: "https://lifeportal.one/nutrition?log=1")!
private let trainingLink = URL(string: "https://lifeportal.one/training")!

private struct Palette {
    let kcal, protein, carb, fat, food, training, danger, accent: Color

    init(_ colours: LpWidgetSnapshot.Colours?) {
        kcal = Color(lpRGB: colours?.kcal, fallback: Color(red: 52 / 255, green: 211 / 255, blue: 153 / 255))
        protein = Color(lpRGB: colours?.protein, fallback: Color(red: 167 / 255, green: 139 / 255, blue: 250 / 255))
        carb = Color(lpRGB: colours?.carb, fallback: Color(red: 56 / 255, green: 189 / 255, blue: 248 / 255))
        fat = Color(lpRGB: colours?.fat, fallback: Color(red: 251 / 255, green: 191 / 255, blue: 36 / 255))
        food = Color(lpRGB: colours?.food, fallback: Color(red: 4 / 255, green: 120 / 255, blue: 87 / 255))
        training = Color(lpRGB: colours?.training, fallback: Color(red: 124 / 255, green: 58 / 255, blue: 237 / 255))
        danger = Color(lpRGB: colours?.danger, fallback: Color(red: 244 / 255, green: 63 / 255, blue: 94 / 255))
        accent = Color(lpRGB: colours?.accent, fallback: .accentColor)
    }
}

struct LpWidgetEntry: TimelineEntry {
    let date: Date
    let snapshot: LpWidgetSnapshot?
    let workout: LpWidgetWorkout?

    fileprivate var palette: Palette { Palette(snapshot?.colours) }

    /// Today's food as the widget should show it: the snapshot's, or an empty new day after the rollover.
    var food: LpWidgetSnapshot.Food? {
        guard let snapshot, let food = snapshot.food else { return nil }
        if snapshot.day.isEmpty || LpWidgetStore.diaryDay(date, dayStartHour: snapshot.dayStartHour) == snapshot.day { return food }
        // A new day: nothing eaten yet. Yesterday's streak still stands if yesterday was logged.
        let yesterday = LpWidgetStore.diaryDay(date.addingTimeInterval(-86_400), dayStartHour: snapshot.dayStartHour)
        let streak = snapshot.day == yesterday && food.loggedToday ? food.loggingStreakDays : 0
        return .init(eatenKcal: 0, targetKcal: food.targetKcal, proteinEatenG: 0, proteinTargetG: food.proteinTargetG, carbEatenG: 0, carbTargetG: food.carbTargetG, fatEatenG: 0, fatTargetG: food.fatTargetG, loggingStreakDays: streak, loggedToday: false, quickLog: food.quickLog)
    }

    var training: LpWidgetSnapshot.Training? { snapshot?.training }

    /// The meal the quick-log buttons log into now, and its foods.
    var quickSlot: String { LpWidgetStore.slot(at: date) }
    var quickFoods: [LpWidgetSnapshot.QuickFood] { food?.quickLog?[quickSlot] ?? [] }
}

struct LpWidgetProvider: TimelineProvider {
    func placeholder(in context: Context) -> LpWidgetEntry {
        LpWidgetEntry(date: Date(), snapshot: .sample, workout: nil)
    }

    func getSnapshot(in context: Context, completion: @escaping (LpWidgetEntry) -> Void) {
        completion(LpWidgetEntry(date: Date(), snapshot: LpWidgetStore.read() ?? (context.isPreview ? .sample : nil), workout: LpWidgetStore.readWorkout()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<LpWidgetEntry>) -> Void) {
        let now = Date()
        let snapshot = LpWidgetStore.read()
        let workout = LpWidgetStore.readWorkout()
        // Now; when a rest ends (the countdown gives way to Set done); when the meal changes (the
        // quick-log buttons follow it); and at the day's rollover. The app reloads on any news.
        var dates: [Date] = [now]
        if let end = workout?.restEndsAt, end > now { dates.append(end) }
        if let snapshot {
            dates.append(LpWidgetStore.nextRollover(after: now, dayStartHour: snapshot.dayStartHour))
            dates.append(contentsOf: mealChanges(after: now))
        }
        let entries = Set(dates).sorted().map { LpWidgetEntry(date: $0, snapshot: snapshot, workout: workout) }
        let last = entries.last?.date ?? now
        completion(Timeline(entries: entries, policy: snapshot == nil && workout == nil ? .never : .after(last.addingTimeInterval(60))))
    }

    /// The next few times the meal changes (10:30, 15:30, 17:00, 21:30).
    private func mealChanges(after date: Date) -> [Date] {
        let calendar = Calendar.current
        let marks = [(10, 30), (15, 30), (17, 0), (21, 30)]
        let today = marks.compactMap { calendar.date(bySettingHour: $0.0, minute: $0.1, second: 0, of: date) }.filter { $0 > date }
        return Array(today.prefix(2))
    }
}

// MARK: - Shared pieces

/// The app card's header: the module's icon on its own tint, its name, and its one quick action.
private struct CardHeader<Action: View>: View {
    let icon: String
    let title: String
    var note: String?
    let hue: Color
    @ViewBuilder var action: () -> Action

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: icon)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(hue)
                .frame(width: 24, height: 24)
                .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(hue.opacity(0.12)))
            Text(title).font(.system(size: 13, weight: .semibold)).lineLimit(1)
            if let note { Text(note).font(.system(size: 11)).foregroundStyle(.tertiary).lineLimit(1) }
            Spacer(minLength: 2)
            action()
        }
    }
}

/// The quick action's tile, like the app's (+ or ▶ on the module's tint).
private struct ActionTile: View {
    let icon: String
    let hue: Color

    var body: some View {
        Image(systemName: icon)
            .font(.system(size: 13, weight: .bold))
            .foregroundStyle(hue)
            .frame(width: 26, height: 26)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(hue.opacity(0.12)))
    }
}

/// Opens the app at `path`: a button on iOS 17 (every size), a link before (not on small).
private struct OpenButton<Label: View>: View {
    let path: String
    let url: URL
    @ViewBuilder var label: () -> Label

    var body: some View {
        if #available(iOSApplicationExtension 17.0, *) {
            Button(intent: LpOpenIntent(path: path)) { label() }.buttonStyle(.plain)
        } else {
            Link(destination: url) { label() }
        }
    }
}

extension View {
    /// iOS 17: what a button is about to change dims until the widget redraws, so a tap is seen
    /// at once (widgets cannot vibrate).
    @ViewBuilder
    func lpChanging() -> some View {
        if #available(iOSApplicationExtension 17.0, *) {
            invalidatableContent()
        } else {
            self
        }
    }
}

/// A workout button (Set done, ±15 s, − / +): iOS 17 runs it in the app; before, it only opens Training.
private struct WorkoutButton<Label: View>: View {
    let action: String
    let sessionId: String
    @ViewBuilder var label: () -> Label

    var body: some View {
        if #available(iOSApplicationExtension 17.0, *) {
            Button(intent: LiveWorkoutActionIntent(action: action, sessionId: sessionId)) { label() }.buttonStyle(.plain)
        } else {
            Link(destination: trainingLink) { label() }
        }
    }
}

private struct Ring: View {
    let value: Int
    let target: Int?
    let unit: String
    let color: Color
    let danger: Color
    var size: CGFloat = 50
    var line: CGFloat = 4.5

    private var over: Bool { target.map { value > $0 } ?? false }
    private var ratio: Double {
        guard let target, target > 0 else { return 0 }
        return min(1, max(0, Double(value) / Double(target)))
    }

    var body: some View {
        ZStack {
            Circle().stroke(Color.secondary.opacity(0.2), lineWidth: line)
            Circle()
                .trim(from: 0, to: ratio)
                .stroke(over ? danger : color, style: StrokeStyle(lineWidth: line, lineCap: .round))
                .rotationEffect(.degrees(-90))
            VStack(spacing: -1) {
                Text(value.formatted()).font(.system(size: size * 0.27, weight: .bold, design: .rounded).monospacedDigit()).minimumScaleFactor(0.6).lineLimit(1)
                Text(unit).font(.system(size: size * 0.18)).foregroundStyle(.tertiary)
            }
            .padding(.horizontal, line + 2)
        }
        .frame(width: size, height: size)
    }
}

private func left(_ value: Int, _ target: Int?) -> String {
    guard let target else { return "No goal" }
    let remaining = target - value
    return "\(abs(remaining).formatted()) \(remaining < 0 ? "over" : "left")"
}

private struct MacroBar: View {
    let label: String
    let value: Int
    let target: Int?
    let color: Color
    let danger: Color

    var body: some View {
        let over = target.map { value > $0 } ?? false
        let ratio = target.map { $0 > 0 ? min(1, Double(value) / Double($0)) : 0 } ?? 0
        VStack(spacing: 2) {
            HStack(spacing: 2) {
                Text(label).font(.system(size: 11, weight: .medium)).lineLimit(1)
                Spacer(minLength: 2)
                Text("\(value) g").font(.system(size: 11).monospacedDigit()).foregroundStyle(over ? danger : .secondary)
            }
            GeometryReader { box in
                ZStack(alignment: .leading) {
                    Capsule().fill(Color.secondary.opacity(0.2))
                    Capsule().fill(over ? danger : color).frame(width: box.size.width * ratio)
                }
            }
            .frame(height: 4)
        }
    }
}

private struct Empty: View {
    let family: WidgetFamily
    let text: String

    var body: some View {
        switch family {
        case .accessoryInline: Text("LifePortal")
        case .accessoryCircular: Image(systemName: "sparkles")
        default: Text(text).font(.caption).foregroundStyle(.secondary).multilineTextAlignment(.center)
        }
    }
}

private extension View {
    /// iOS 17 wants the background declared for the system to place it; earlier versions draw it.
    @ViewBuilder
    func lpBackground(_ family: WidgetFamily) -> some View {
        let accessory = family == .accessoryCircular || family == .accessoryRectangular || family == .accessoryInline
        if #available(iOSApplicationExtension 17.0, *) {
            if accessory {
                containerBackground(for: .widget) { Color.clear }
            } else {
                containerBackground(for: .widget) { Color(uiColor: .systemBackground) }
            }
        } else if accessory {
            self
        } else {
            padding().background(Color(uiColor: .systemBackground))
        }
    }
}

// MARK: - Food

struct LpTodayWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "LpToday", provider: LpWidgetProvider()) { entry in
            FoodView(entry: entry)
        }
        .configurationDisplayName("Food")
        .description("Today’s calories and macros, with one-tap logging of the foods you eat most.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .accessoryCircular, .accessoryRectangular, .accessoryInline])
    }
}

private struct FoodView: View {
    @Environment(\.widgetFamily) private var family
    let entry: LpWidgetEntry

    var body: some View {
        Group {
            if let food = entry.food {
                switch family {
                case .accessoryCircular: CircularFood(food: food)
                case .accessoryRectangular: RectangularFood(food: food)
                case .accessoryInline: Text(inlineFood(food))
                case .systemSmall: SmallFood(food: food, palette: entry.palette)
                case .systemLarge: LargeFood(entry: entry, food: food)
                default: MediumFood(entry: entry, food: food)
                }
            } else {
                Empty(family: family, text: "Open LifePortal to see today")
            }
        }
        .widgetURL(foodLink)
        .lpBackground(family)
    }
}

private struct FoodHeader: View {
    let food: LpWidgetSnapshot.Food
    let palette: Palette
    var compact = false

    var body: some View {
        CardHeader(icon: "fork.knife", title: "Food", note: compact ? nil : "Today", hue: palette.food) {
            if food.loggingStreakDays > 1 && !compact {
                HStack(spacing: 2) {
                    Image(systemName: "flame.fill").foregroundStyle(palette.fat)
                    Text("\(food.loggingStreakDays)").monospacedDigit()
                }
                .font(.system(size: 11, weight: .semibold))
            }
            OpenButton(path: "/nutrition?log=1", url: foodLogLink) { ActionTile(icon: "plus", hue: palette.food) }
        }
    }
}

private struct FourRings: View {
    let food: LpWidgetSnapshot.Food
    let palette: Palette
    var size: CGFloat = 50

    var body: some View {
        HStack(alignment: .top, spacing: 4) {
            ring("Calories", food.eatenKcal, food.targetKcal, "kcal", palette.kcal)
            ring("Protein", food.proteinEatenG, food.proteinTargetG, "g", palette.protein)
            ring("Carbs", food.carbEatenG ?? 0, food.carbTargetG, "g", palette.carb)
            ring("Fat", food.fatEatenG ?? 0, food.fatTargetG, "g", palette.fat)
        }
    }

    private func ring(_ label: String, _ value: Int, _ target: Int?, _ unit: String, _ color: Color) -> some View {
        VStack(spacing: 2) {
            Ring(value: value, target: target, unit: unit, color: color, danger: palette.danger, size: size)
            Text(label).font(.system(size: 10, weight: .medium)).lineLimit(1)
            Text(left(value, target)).font(.system(size: 9).monospacedDigit()).foregroundStyle(.secondary).lineLimit(1)
        }
        .frame(maxWidth: .infinity)
    }
}

/// The app's half-width card: calories as a ring, the three macros as bars beside it.
private struct SmallFood: View {
    let food: LpWidgetSnapshot.Food
    let palette: Palette

    var body: some View {
        VStack(spacing: 8) {
            FoodHeader(food: food, palette: palette, compact: true)
            HStack(spacing: 8) {
                VStack(spacing: 2) {
                    Ring(value: food.eatenKcal, target: food.targetKcal, unit: "kcal", color: palette.kcal, danger: palette.danger, size: 56).lpChanging()
                    Text(left(food.eatenKcal, food.targetKcal)).font(.system(size: 9).monospacedDigit()).foregroundStyle(.secondary).lineLimit(1)
                }
                VStack(spacing: 6) {
                    MacroBar(label: "Protein", value: food.proteinEatenG, target: food.proteinTargetG, color: palette.protein, danger: palette.danger)
                    MacroBar(label: "Carbs", value: food.carbEatenG ?? 0, target: food.carbTargetG, color: palette.carb, danger: palette.danger)
                    MacroBar(label: "Fat", value: food.fatEatenG ?? 0, target: food.fatTargetG, color: palette.fat, danger: palette.danger)
                }
            }
            .frame(maxHeight: .infinity)
        }
    }
}

private struct QuickChip: View {
    let food: LpWidgetSnapshot.QuickFood
    let slot: String
    let hue: Color

    var body: some View {
        let label = HStack(spacing: 3) {
            Image(systemName: "plus").font(.system(size: 9, weight: .bold))
            Text(food.name).lineLimit(1)
            Text("\(food.amount)\(food.unit)").foregroundStyle(.secondary).lineLimit(1).layoutPriority(1)
        }
        .font(.system(size: 11, weight: .medium))
        .padding(.horizontal, 8)
        .padding(.vertical, 5)
        .background(Capsule().fill(hue.opacity(0.12)))
        if #available(iOSApplicationExtension 17.0, *) {
            Button(intent: LpQuickLogIntent(food: food, slot: slot)) { label }.buttonStyle(.plain)
        } else {
            Link(destination: foodLogLink) { label }
        }
    }
}

private let slotNames = ["breakfast": "Breakfast", "lunch": "Lunch", "dinner": "Dinner", "snack": "Snack"]

/// The app's full card: four rings, and a row of the foods most logged at this meal.
private struct MediumFood: View {
    let entry: LpWidgetEntry
    let food: LpWidgetSnapshot.Food

    var body: some View {
        let palette = entry.palette
        VStack(spacing: 6) {
            FoodHeader(food: food, palette: palette)
            FourRings(food: food, palette: palette, size: entry.quickFoods.isEmpty ? 52 : 44).lpChanging()
                .frame(maxHeight: .infinity)
            if !entry.quickFoods.isEmpty {
                HStack(spacing: 5) {
                    ForEach(entry.quickFoods.prefix(2), id: \.self) { item in
                        QuickChip(food: item, slot: entry.quickSlot, hue: palette.food)
                    }
                    Spacer(minLength: 0)
                }
            }
        }
    }
}

/// Four rings, then the meal's quick-log foods as rows with their numbers.
private struct LargeFood: View {
    let entry: LpWidgetEntry
    let food: LpWidgetSnapshot.Food

    var body: some View {
        let palette = entry.palette
        VStack(alignment: .leading, spacing: 10) {
            FoodHeader(food: food, palette: palette)
            FourRings(food: food, palette: palette, size: 60).lpChanging()
            Divider()
            Text("Quick log · \(slotNames[entry.quickSlot] ?? "Snack")").font(.system(size: 12, weight: .semibold)).foregroundStyle(.secondary)
            if entry.quickFoods.isEmpty {
                Text("Foods you log at this meal show here, one tap to log again.").font(.caption).foregroundStyle(.secondary)
            }
            ForEach(entry.quickFoods.prefix(3), id: \.self) { item in
                HStack(spacing: 8) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(item.name).font(.system(size: 13, weight: .medium)).lineLimit(1)
                        Text("\(item.amount) \(item.unit) · \(item.energyKcal) kcal · P \(item.proteinMg / 1000) g").font(.system(size: 11).monospacedDigit()).foregroundStyle(.secondary).lineLimit(1)
                    }
                    Spacer(minLength: 4)
                    if #available(iOSApplicationExtension 17.0, *) {
                        Button(intent: LpQuickLogIntent(food: item, slot: entry.quickSlot)) { ActionTile(icon: "plus", hue: palette.food) }.buttonStyle(.plain)
                    }
                }
            }
            Spacer(minLength: 0)
        }
    }
}

private func inlineFood(_ food: LpWidgetSnapshot.Food) -> String {
    guard let target = food.targetKcal else { return "\(food.eatenKcal.formatted()) kcal" }
    let remaining = target - food.eatenKcal
    return remaining >= 0 ? "\(remaining.formatted()) kcal left" : "\((-remaining).formatted()) kcal over"
}

private struct CircularFood: View {
    let food: LpWidgetSnapshot.Food

    var body: some View {
        let ratio = food.targetKcal.map { $0 > 0 ? min(1, Double(food.eatenKcal) / Double($0)) : 0 } ?? 0
        Gauge(value: ratio) {
            Image(systemName: "fork.knife")
        } currentValueLabel: {
            Text(compact(food.targetKcal.map { max(0, $0 - food.eatenKcal) } ?? food.eatenKcal))
        }
        .gaugeStyle(.accessoryCircularCapacity)
    }
}

private struct RectangularFood: View {
    let food: LpWidgetSnapshot.Food

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(inlineFood(food)).font(.headline).widgetAccentable()
            Text("P \(food.proteinEatenG) · C \(food.carbEatenG ?? 0) · F \(food.fatEatenG ?? 0) g").monospacedDigit()
            if food.loggingStreakDays > 1 { Label("\(food.loggingStreakDays)-day streak", systemImage: "flame.fill") }
        }
        .font(.caption)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// "1.2k" in a lock-screen circle, which fits three or four characters.
private func compact(_ value: Int) -> String {
    value >= 1000 ? String(format: "%.1fk", Double(value) / 1000) : "\(value)"
}

// MARK: - Training

struct LpWorkoutWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "LpWorkout", provider: LpWidgetProvider()) { entry in
            TrainingView(entry: entry)
        }
        .configurationDisplayName("Training")
        .description("Start your next workout, then log sets and run your rest from here.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular, .accessoryInline])
    }
}

private struct TrainingView: View {
    @Environment(\.widgetFamily) private var family
    let entry: LpWidgetEntry

    var body: some View {
        Group {
            if let workout = entry.workout {
                switch family {
                case .accessoryCircular: CircularWorkout(workout: workout, now: entry.date)
                case .accessoryRectangular: RectangularWorkout(workout: workout, now: entry.date)
                case .accessoryInline: Text("\(workout.exercise ?? workout.title)\(workout.setLabel.map { " · \($0)" } ?? "")")
                case .systemSmall: SmallWorkout(workout: workout, now: entry.date, palette: entry.palette)
                default: MediumWorkout(workout: workout, now: entry.date, palette: entry.palette)
                }
            } else if let training = entry.training {
                switch family {
                case .accessoryCircular:
                    VStack(spacing: 0) {
                        Image(systemName: "dumbbell.fill").font(.caption)
                        Text("\(training.streakWeeks)").font(.title3.weight(.bold)).monospacedDigit()
                        Text("wk").font(.caption2)
                    }
                    .widgetAccentable()
                case .accessoryRectangular:
                    VStack(alignment: .leading, spacing: 1) {
                        Text(training.next.map { "Next: \($0.workoutName)" } ?? "\(training.workoutsThisWeek) this week").font(.headline).lineLimit(1).widgetAccentable()
                        if let next = training.next { Text(next.planName).lineLimit(1) }
                        Text(weekLine(training)).lineLimit(1)
                    }
                    .font(.caption)
                    .frame(maxWidth: .infinity, alignment: .leading)
                case .accessoryInline: Text(training.next.map { "Next: \($0.workoutName)" } ?? "\(training.workoutsThisWeek) workouts this week")
                default: NextWorkout(training: training, palette: entry.palette, wide: family == .systemMedium, today: entry.snapshot.map { LpWidgetStore.diaryDay(entry.date, dayStartHour: $0.dayStartHour) })
                }
            } else {
                Empty(family: family, text: "Open LifePortal to see your training")
            }
        }
        .widgetURL(trainingLink)
        .lpBackground(family)
    }
}

private func weekLine(_ training: LpWidgetSnapshot.Training) -> String {
    let week = "\(training.workoutsThisWeek) this week"
    return training.streakWeeks > 1 ? "\(week) · \(training.streakWeeks)-week streak" : week
}

private func startPath(_ next: LpWidgetSnapshot.Next?) -> String {
    guard let next, let plan = next.planId, let workout = next.planWorkoutId else { return "/training" }
    return "/training?start=\(plan).\(workout)"
}

/// No workout open: Home's Training card as the app draws it ("this week", workouts and time,
/// then the newest record or the last workout), with ▶ that starts the plan's next workout.
private struct NextWorkout: View {
    let training: LpWidgetSnapshot.Training
    let palette: Palette
    let wide: Bool
    /// The diary day the entry is drawn for.
    var today: String?

    /// LP-476, LP-480: the plan's next workout once its day has come; before, the record line stays.
    /// A plan with training days shows it on those days only, also on days drawn after the snapshot.
    private var dueNext: LpWidgetSnapshot.Next? {
        guard let next = training.next, let due = next.due, let today, today >= due else { return nil }
        if let days = next.trainingDays, !days.isEmpty, let weekday = isoWeekday(today), !days.contains(weekday) { return nil }
        return next
    }

    /// 1 Monday … 7 Sunday, of a `yyyy-MM-dd` diary day.
    private func isoWeekday(_ day: String) -> Int? {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = "yyyy-MM-dd"
        guard let date = formatter.date(from: day) else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC") ?? .current
        return (calendar.component(.weekday, from: date) + 5) % 7 + 1
    }

    var body: some View {
        let path = startPath(training.next)
        let stats = training.card?.stats ?? [
            .init(label: "Workouts", value: "\(training.workoutsThisWeek)", tone: nil),
            .init(label: "Week streak", value: "\(training.streakWeeks)", tone: nil),
        ]
        VStack(alignment: .leading, spacing: 6) {
            CardHeader(icon: "dumbbell.fill", title: "Training", hue: palette.training) {
                OpenButton(path: path, url: URL(string: "https://lifeportal.one\(path)") ?? trainingLink) { ActionTile(icon: "play.fill", hue: palette.training) }
            }
            Spacer(minLength: 0)
            Text(training.card?.subtitle ?? "this week").font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(1)
            HStack(alignment: .top, spacing: 12) {
                ForEach(Array(stats.prefix(wide ? 3 : 2).enumerated()), id: \.offset) { _, stat in
                    VStack(alignment: .leading, spacing: 1) {
                        Text(stat.value).font(.system(size: 17, weight: .bold).monospacedDigit()).foregroundStyle(tone(stat.tone)).lineLimit(1).minimumScaleFactor(0.6)
                        Text(stat.label).font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(1)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            if !wide, let next = dueNext {
                Divider()
                // One line, as the record line it stands in for, so the widget's layout does not move.
                (Text(next.workoutName).font(.system(size: 14, weight: .bold)).foregroundColor(palette.training)
                    + Text("  next up").font(.system(size: 11)).foregroundColor(.secondary))
                    .lineLimit(1)
            } else if !wide, let third = stats.dropFirst(2).first {
                Divider()
                (Text(third.value).font(.system(size: 14, weight: .bold)).foregroundColor(tone(third.tone))
                    + Text("  \(third.label)").font(.system(size: 11)).foregroundColor(.secondary))
                    .lineLimit(1)
            } else if wide, let next = training.next {
                Divider()
                (Text("Next up  ").font(.system(size: 11)).foregroundColor(.secondary)
                    + Text(next.workoutName).font(.system(size: 13, weight: .semibold))
                    + Text("  · \(next.planName)").font(.system(size: 11)).foregroundColor(.secondary))
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// The app's tones: good is the success green, warn amber.
    private func tone(_ name: String?) -> Color {
        switch name {
        case "good": return palette.kcal
        case "warn": return palette.fat
        case "bad": return palette.danger
        default: return .primary
        }
    }
}

/// The elapsed time (standing still while paused), as the Live Activity shows it.
private struct Elapsed: View {
    let workout: LpWidgetWorkout

    var body: some View {
        if workout.paused {
            Text(clock(workout.elapsedSeconds ?? 0)).monospacedDigit()
        } else {
            Text(workout.startedAt, style: .timer).monospacedDigit()
        }
    }

    private func clock(_ seconds: Int) -> String {
        let h = seconds / 3600, m = (seconds % 3600) / 60, s = seconds % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, s) : String(format: "%d:%02d", m, s)
    }
}

private struct Countdown: View {
    let end: Date
    let now: Date

    var body: some View {
        Text(timerInterval: min(now, end)...end, countsDown: true).monospacedDigit()
    }
}

/// A round key: − / +, ±15, or the filled ✓. 36 pt: about the size of the app's own steppers.
private struct RoundKey: View {
    let label: String
    var symbol = false
    var filled = false
    let hue: Color
    var size: CGFloat = 36

    var body: some View {
        Group {
            if symbol {
                Image(systemName: label).font(.system(size: size * 0.38, weight: .bold))
            } else {
                Text(label).font(.system(size: size * 0.34, weight: .bold).monospacedDigit()).minimumScaleFactor(0.7)
            }
        }
        .frame(width: size, height: size)
        .background(Circle().fill(filled ? hue : hue.opacity(0.16)))
        .foregroundStyle(filled ? Color.white : hue)
        .contentShape(Circle())
    }
}

/// − value + in one capsule: the next set's weight or reps.
private struct ValueStepper: View {
    let value: String
    let unit: String
    let down: String
    let up: String
    let sessionId: String
    let hue: Color

    var body: some View {
        HStack(spacing: 0) {
            WorkoutButton(action: down, sessionId: sessionId) { RoundKey(label: "minus", symbol: true, hue: hue) }
            VStack(spacing: -2) {
                Text(value).font(.system(size: 18, weight: .bold, design: .rounded).monospacedDigit()).lineLimit(1).minimumScaleFactor(0.6).lpChanging()
                Text(unit).font(.system(size: 9, weight: .medium)).foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity)
            WorkoutButton(action: up, sessionId: sessionId) { RoundKey(label: "plus", symbol: true, hue: hue) }
        }
        .padding(2)
        .background(Capsule().fill(hue.opacity(0.07)))
    }
}

/// "85 kg" → ("85", "kg").
private func splitWeight(_ text: String) -> (String, String) {
    guard let space = text.lastIndex(of: " ") else { return (text, "kg") }
    return (String(text[..<space]), String(text[text.index(after: space)...]))
}

/// The rest: a bar that drains and the time left, side by side with the buttons around it.
private struct RestBlock: View {
    let start: Date
    let end: Date
    let now: Date
    let hue: Color

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 4) {
                Text("Rest").font(.system(size: 10, weight: .medium)).foregroundStyle(.secondary)
                Spacer(minLength: 0)
                Countdown(end: end, now: now)
                    .font(.system(size: 17, weight: .bold, design: .rounded))
                    .multilineTextAlignment(.trailing)
                    .frame(maxWidth: 64, alignment: .trailing)
                    .lpChanging()
            }
            ProgressView(timerInterval: min(start, end)...end, countsDown: true) { EmptyView() } currentValueLabel: { EmptyView() }
                .progressViewStyle(.linear)
                .tint(hue)
                .labelsHidden()
        }
        .padding(.horizontal, 10)
        .frame(maxWidth: .infinity, minHeight: 36)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(hue.opacity(0.07)))
    }
}

/// The big Set done.
private struct SetDonePill: View {
    let hue: Color

    var body: some View {
        Label("Set done", systemImage: "checkmark")
            .font(.system(size: 14, weight: .semibold))
            .frame(maxWidth: .infinity, minHeight: 38)
            .background(Capsule().fill(hue))
            .foregroundStyle(.white)
            .contentShape(Capsule())
            .lpChanging()
    }
}

/// The bottom row. Resting: (−15) the rest (+15) and ✓, which logs the next set now, ending the
/// rest early. Otherwise Set done across, or why it cannot be pressed.
private struct WorkoutAction: View {
    let workout: LpWidgetWorkout
    let now: Date
    let palette: Palette
    var compact = false

    var body: some View {
        if workout.paused {
            Text("Paused").font(.system(size: 13, weight: .semibold)).foregroundStyle(.secondary).frame(maxWidth: .infinity, minHeight: 38)
        } else if let end = workout.restEndsAt, workout.resting(at: now) {
            HStack(spacing: 6) {
                if !compact { WorkoutButton(action: "restLess", sessionId: workout.sessionId) { RoundKey(label: "−15", hue: palette.training) } }
                RestBlock(start: workout.restStartedAt ?? now, end: end, now: now, hue: palette.training)
                if !compact { WorkoutButton(action: "restMore", sessionId: workout.sessionId) { RoundKey(label: "+15", hue: palette.training) } }
                if workout.canLogSet {
                    WorkoutButton(action: "setDone", sessionId: workout.sessionId) { RoundKey(label: "checkmark", symbol: true, filled: true, hue: palette.training) }
                }
            }
        } else if workout.canLogSet {
            WorkoutButton(action: "setDone", sessionId: workout.sessionId) { SetDonePill(hue: palette.training) }
        } else {
            Text(workout.exercise == nil ? "All sets done" : "Open to log").font(.system(size: 13)).foregroundStyle(.secondary).frame(maxWidth: .infinity, minHeight: 38)
        }
    }
}

/// The exercise, and on the right the workout's time, standing on the same line.
private struct WorkoutHeading: View {
    let workout: LpWidgetWorkout
    let palette: Palette
    var lines = 1

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(workout.exercise ?? "Every exercise done").font(.system(size: 15, weight: .bold)).lineLimit(lines).minimumScaleFactor(0.8)
            Spacer(minLength: 4)
            Elapsed(workout: workout)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(workout.paused ? .secondary : palette.training)
                .multilineTextAlignment(.trailing)
                .frame(width: 52, alignment: .trailing)
        }
    }
}

private struct SmallWorkout: View {
    let workout: LpWidgetWorkout
    let now: Date
    let palette: Palette

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            WorkoutHeading(workout: workout, palette: palette, lines: 2)
            if let label = workout.setLabel { Text(label).font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(1) }
            Spacer(minLength: 0)
            if let detail = workout.setDetail {
                Text(detail).font(.system(size: 17, weight: .bold, design: .rounded).monospacedDigit()).lineLimit(1).minimumScaleFactor(0.6).lpChanging()
            }
            WorkoutAction(workout: workout, now: now, palette: palette, compact: true)
        }
    }
}

/// The set with steppers for its weight and reps, then the rest or Set done.
private struct MediumWorkout: View {
    let workout: LpWidgetWorkout
    let now: Date
    let palette: Palette

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            WorkoutHeading(workout: workout, palette: palette)
            Text([workout.setLabel, workout.title].compactMap { $0 }.joined(separator: " · ")).font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(1)
            if !workout.paused, workout.weightText != nil || workout.repsText != nil {
                HStack(spacing: 8) {
                    if let weight = workout.weightText {
                        let (value, unit) = splitWeight(weight)
                        ValueStepper(value: value, unit: unit, down: "weightDown", up: "weightUp", sessionId: workout.sessionId, hue: palette.training)
                    }
                    if let reps = workout.repsText {
                        ValueStepper(value: reps, unit: "reps", down: "repsDown", up: "repsUp", sessionId: workout.sessionId, hue: palette.training)
                    }
                }
            } else if let detail = workout.setDetail {
                Text(detail).font(.system(size: 20, weight: .bold, design: .rounded).monospacedDigit()).lineLimit(1).minimumScaleFactor(0.6).frame(minHeight: 40).lpChanging()
            }
            Spacer(minLength: 0)
            WorkoutAction(workout: workout, now: now, palette: palette)
        }
    }
}

private struct CircularWorkout: View {
    let workout: LpWidgetWorkout
    let now: Date

    var body: some View {
        VStack(spacing: 0) {
            Image(systemName: "dumbbell.fill").font(.caption)
            if let end = workout.restEndsAt, workout.resting(at: now) {
                Countdown(end: end, now: now).font(.system(size: 13, weight: .bold)).multilineTextAlignment(.center)
            } else {
                Elapsed(workout: workout).font(.system(size: 12, weight: .semibold)).multilineTextAlignment(.center)
            }
        }
        .widgetAccentable()
    }
}

private struct RectangularWorkout: View {
    let workout: LpWidgetWorkout
    let now: Date

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(workout.exercise ?? workout.title).font(.headline).lineLimit(1).widgetAccentable()
            Text([workout.setLabel, workout.setDetail].compactMap { $0 }.joined(separator: " · ")).lineLimit(1)
            if let end = workout.restEndsAt, workout.resting(at: now) {
                HStack(spacing: 3) {
                    Text("Rest")
                    Countdown(end: end, now: now)
                }
            } else {
                Elapsed(workout: workout)
            }
        }
        .font(.caption)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
