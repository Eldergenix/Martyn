import AppKit
import SwiftUI

public typealias ChangeCallback = @convention(c) (Int32, UnsafeMutableRawPointer?) -> Void

private final class NotificationsModel: ObservableObject {
    @Published var checked: Bool
    @Published var enabled: Bool
    @Published var dark: Bool
    @Published var reduceMotion: Bool
    var onChange: ((Bool) -> Void)?
    private var pendingValue: Bool?
    private var observedPending = false

    init(checked: Bool, disabled: Bool, dark: Bool, reduceMotion: Bool) {
        self.checked = checked
        self.enabled = !disabled
        self.dark = dark
        self.reduceMotion = reduceMotion
    }

    func userChanged(_ value: Bool) {
        guard enabled, checked != value else { return }
        checked = value
        // Keep the native control locked until the renderer acknowledges its
        // pending write. Layout updates must not submit the same change twice.
        pendingValue = value
        observedPending = false
        enabled = false
        onChange?(value)
    }

    func update(checked: Bool, disabled: Bool, dark: Bool, reduceMotion: Bool) {
        if self.dark != dark { self.dark = dark }
        if self.reduceMotion != reduceMotion { self.reduceMotion = reduceMotion }
        if let pending = pendingValue {
            if disabled {
                observedPending = true
                return
            }
            guard observedPending || checked == pending else { return }
            pendingValue = nil
        }
        if self.checked != checked { self.checked = checked }
        if enabled != !disabled { enabled = !disabled }
    }
}

private struct NotificationsToggle: View {
    @ObservedObject var model: NotificationsModel

    var body: some View {
        Toggle("Notifications", isOn: Binding(
            get: { model.checked },
            set: { model.userChanged($0) }
        ))
        .toggleStyle(.switch)
        .tint(.green)
        .labelsHidden()
        .controlSize(.regular)
        .disabled(!model.enabled)
        .accessibilityLabel("Notifications")
        // Chromium owns keyboard navigation and the accessible web-switch
        // proxy. The SwiftUI control supplies native drawing and mouse input.
        .accessibilityHidden(true)
        .environment(\.colorScheme, model.dark ? .dark : .light)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .trailing)
        .transaction { transaction in
            if model.reduceMotion { transaction.disablesAnimations = true }
        }
    }
}

private final class HostedNotificationsSwitch {
    let id: String
    weak var parent: NSView?
    let model: NotificationsModel
    let view: NSHostingView<NotificationsToggle>

    init(id: String, parent: NSView, checked: Bool, disabled: Bool, dark: Bool,
         reduceMotion: Bool, context: UnsafeMutableRawPointer?, callback: ChangeCallback?) {
        self.id = id
        self.parent = parent
        model = NotificationsModel(checked: checked, disabled: disabled, dark: dark,
                                   reduceMotion: reduceMotion)
        view = NSHostingView(rootView: NotificationsToggle(model: model))
        view.sizingOptions = []
        view.wantsLayer = true
        view.layer?.backgroundColor = NSColor.clear.cgColor
        model.onChange = { checked in callback?(checked ? 1 : 0, context) }
        parent.addSubview(view, positioned: .above, relativeTo: nil)
    }

    func remove() {
        model.onChange = nil
        view.isHidden = true
        view.removeFromSuperview()
    }
}

// Electron runs its main JavaScript and AppKit event loop on the same thread.
// Never dispatch a raw Electron view pointer to another queue.
private var activeSwitch: HostedNotificationsSwitch?

@_cdecl("praxa_notifications_switch_update")
public func updateNotificationsSwitch(_ rawView: UnsafeMutableRawPointer?, _ rawId: UnsafePointer<CChar>?,
                               _ x: Double, _ y: Double, _ width: Double, _ height: Double,
                               _ checked: Int32, _ disabled: Int32, _ visible: Int32,
                               _ dark: Int32, _ reduceMotion: Int32,
                               _ context: UnsafeMutableRawPointer?, _ callback: ChangeCallback?) -> Int32 {
    guard Thread.isMainThread, let rawView, let rawId,
          x.isFinite, y.isFinite, width.isFinite, height.isFinite,
          width > 0, height > 0 else { return 0 }
    let handleView = Unmanaged<NSView>.fromOpaque(rawView).takeUnretainedValue()
    guard let window = handleView.window, let parent = window.contentView else { return 0 }
    let id = String(cString: rawId)
    if let current = activeSwitch, current.id != id || current.parent !== parent {
        current.remove()
        activeSwitch = nil
    }
    if activeSwitch == nil {
        activeSwitch = HostedNotificationsSwitch(id: id, parent: parent, checked: checked != 0,
            disabled: disabled != 0, dark: dark != 0, reduceMotion: reduceMotion != 0,
            context: context, callback: callback)
    }
    guard let current = activeSwitch else { return 0 }
    let frame = NSRect(x: parent.bounds.minX + x,
        y: parent.isFlipped ? parent.bounds.minY + y : parent.bounds.maxY - y - height,
        width: width, height: height)
    current.view.frame = frame
    current.view.appearance = NSAppearance(named: dark != 0 ? .darkAqua : .aqua)
    current.view.isHidden = visible == 0
    var transaction = Transaction()
    transaction.disablesAnimations = reduceMotion != 0
    withTransaction(transaction) {
        current.model.update(checked: checked != 0, disabled: disabled != 0,
            dark: dark != 0, reduceMotion: reduceMotion != 0)
    }
    return 1
}

@_cdecl("praxa_notifications_switch_remove")
public func removeNotificationsSwitch(_ rawId: UnsafePointer<CChar>?) {
    guard Thread.isMainThread else { return }
    if let rawId, activeSwitch?.id != String(cString: rawId) { return }
    activeSwitch?.remove()
    activeSwitch = nil
}
