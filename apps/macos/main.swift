import AppKit
import WebKit
import Security
import LocalAuthentication

private func localized(_ key: String) -> String { NSLocalizedString(key, comment: "") }

// Each web origin gets its own namespace. The bridge accepts no arbitrary
// service, key material, filenames, external URLs or subframe requests.
final class KeychainBridge: NSObject, WKScriptMessageHandlerWithReply {
    let origin: URL
    init(_ origin: URL) { self.origin = origin }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        let frame = message.frameInfo
        guard frame.isMainFrame, frame.securityOrigin.protocol == "https",
              frame.securityOrigin.host.lowercased() == origin.host?.lowercased(),
              (frame.securityOrigin.port == 0 ? 443 : frame.securityOrigin.port) == (origin.port ?? 443),
              let request = message.body as? [String: String], let action = request["action"],
              ["create", "read", "remove"].contains(action),
              let id = request["id"], id.count == 32, Data(base64Encoded: id)?.count == 24
        else { replyHandler(nil, localized("Solicitud rechazada")); return }
        let service = "app.klipby.vault." + origin.absoluteString
        DispatchQueue.global(qos: .userInitiated).async {
            let result = Self.perform(action, service, id)
            DispatchQueue.main.async {
                replyHandler(result, result == nil ? localized("Llavero no disponible") : nil)
            }
        }
    }

    nonisolated static func perform(_ action: String, _ service: String, _ id: String) -> String? {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword, kSecAttrAccount as String: id,
            kSecAttrService as String: service, kSecUseDataProtectionKeychain as String: true,
            kSecAttrSynchronizable as String: false
        ]
        if action == "create" {
            guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
                                                                .userPresence, nil) else { return nil }
            var raw = Data(count: 32)
            defer { raw.resetBytes(in: 0..<32) }
            guard raw.withUnsafeMutableBytes({ SecRandomCopyBytes(kSecRandomDefault, 32, $0.baseAddress!) }) == errSecSuccess else { return nil }
            query[kSecAttrAccessControl as String] = access
            query[kSecValueData as String] = raw
            return SecItemAdd(query as CFDictionary, nil) == errSecSuccess ? "ok" : nil
        }
        if action == "remove" { return SecItemDelete(query as CFDictionary) == errSecSuccess ? "ok" : nil }
        let context = LAContext()
        defer { context.invalidate() }
        context.localizedReason = localized("Abrir la bóveda de Klipby en este Mac")
        query[kSecUseAuthenticationContext as String] = context
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var output: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &output) == errSecSuccess,
              let data = output as? Data, data.count == 32 else { return nil }
        return data.base64EncodedString()
    }
}

@MainActor
final class Desktop: NSObject, NSApplicationDelegate, WKNavigationDelegate {
    var window: NSWindow!
    var origin: URL!
    var web: WKWebView!
    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu = NSMenu()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: localized("Salir de Klipby"), action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let mainItem = NSMenuItem()
        menu.addItem(mainItem)
        mainItem.submenu = appMenu
        let edit = NSMenu(title: localized("Edición"))
        for (name, selector, key) in [(localized("Deshacer"),"undo:","z"),(localized("Cortar"),"cut:","x"),(localized("Copiar"),"copy:","c"),(localized("Pegar"),"paste:","v"),(localized("Seleccionar todo"),"selectAll:","a")] {
            edit.addItem(withTitle: name, action: NSSelectorFromString(selector), keyEquivalent: key)
        }
        let editItem = NSMenuItem()
        menu.addItem(editItem)
        editItem.submenu = edit
        NSApp.mainMenu = menu
        NSApp.activate(ignoringOtherApps: true)
        origin = URL(string: "https://klipby.netlify.app/")!
        let config = WKWebViewConfiguration()
        config.userContentController.addScriptMessageHandler(KeychainBridge(origin), contentWorld: .page, name: "klipby")
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1060, height: 760), styleMask: [.titled,.closable,.miniaturizable,.resizable], backing: .buffered, defer: false)
        window.title = "Klipby · " + origin.host!
        window.minSize = NSSize(width: 470, height: 460)
        window.contentView = web
        window.center()
        window.makeKeyAndOrderFront(nil)
        web.load(URLRequest(url: origin))
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if navigationAction.navigationType == .linkActivated, navigationAction.targetFrame == nil,
           navigationAction.sourceFrame.isMainFrame, navigationAction.request.url == origin {
            NSWorkspace.shared.open(origin)
            decisionHandler(.cancel)
            return
        }
        guard let url = navigationAction.request.url, navigationAction.targetFrame?.isMainFrame == true,
              url.scheme == origin.scheme, url.host == origin.host, (url.port ?? 443) == (origin.port ?? 443),
              url.user == nil, url.password == nil else { decisionHandler(.cancel); return }
        decisionHandler(.allow)
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code == NSURLErrorCancelled { return }
        let alert = NSAlert()
        alert.messageText = localized("No se pudo conectar")
        alert.informativeText = localized("Comprueba tu conexión a Internet y vuelve a intentar abrir Klipby.")
        alert.addButton(withTitle:localized("Reintentar"))
        alert.addButton(withTitle:localized("Salir"))
        if alert.runModal() == .alertFirstButtonReturn { web.load(URLRequest(url:origin)) } else { NSApp.terminate(nil) }
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}
MainActor.assumeIsolated {
let app = NSApplication.shared
let delegate = Desktop()
app.delegate = delegate
app.setActivationPolicy(.regular)
withExtendedLifetime(delegate) { app.run() }
}
