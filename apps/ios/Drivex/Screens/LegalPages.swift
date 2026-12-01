import SwiftUI

/// Terms, privacy policy and account deletion: the site's texts (legal.json, from apps/customer/src/content/legal.ts),
/// in the app's language. They open without signing in too, from the sign-in page.
enum Legal {
    struct Section: Decodable { let h: String; let p: [String] }
    struct Doc: Decodable { let title: String; let updated: String; let intro: String; let sections: [Section] }

    private static let all: [String: [String: Doc]] = {
        guard let url = Bundle.main.url(forResource: "legal", withExtension: "json"), let data = try? Data(contentsOf: url) else { return [:] }
        return (try? JSONDecoder().decode([String: [String: Doc]].self, from: data)) ?? [:]
    }()

    static func doc(_ id: String) -> Doc? { all[id]?[I18n.shared.lang.rawValue] ?? all[id]?["en"] }
}

struct LegalPage: View {
    let id: String
    var body: some View {
        let doc = Legal.doc(id)
        InnerPage(title: doc?.title ?? "") {
            if let doc { LegalBody(doc: doc) }
        }
    }
}

private struct LegalBody: View {
    let doc: Legal.Doc
    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            Text(doc.updated).font(.dx(14)).foregroundStyle(Color.inkFaint)
            Text(doc.intro).font(.dx(15)).foregroundStyle(Color.ink).lineSpacing(4)
            ForEach(doc.sections, id: \.h) { s in
                VStack(alignment: .leading, spacing: 8) {
                    Text(s.h).font(.dx(18, .semibold)).foregroundStyle(Color.ink)
                    ForEach(s.p, id: \.self) { line in
                        if line.hasPrefix("• ") {
                            HStack(alignment: .top, spacing: 8) {
                                Circle().fill(Color.brand).frame(width: 6, height: 6).padding(.top, 8)
                                Text(String(line.dropFirst(2)))
                            }
                        } else {
                            Text(line)
                        }
                    }
                    .font(.dx(15)).foregroundStyle(Color.inkMuted).lineSpacing(4)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .textSelection(.enabled)
        .appear()
    }
}

/// The account deletion page, with a request form sent by email or WhatsApp (nothing is deleted from the app itself).
struct DeleteAccountView: View {
    @Environment(AppStore.self) private var store
    @Environment(Router.self) private var router
    @State private var sure = false
    @State private var asking = false // second confirmation
    @State private var busy = false
    @State private var error = ""

    var body: some View {
        let doc = Legal.doc("delete")
        InnerPage(title: doc?.title ?? t("Delete my account")) {
            if let doc { LegalBody(doc: doc) }
            VStack(alignment: .leading, spacing: 12) {
                if store.user == nil {
                    Text(t("Sign in to the app with your mobile number, then open this page to delete your account."))
                        .font(.dx(14)).foregroundStyle(Color.ink)
                } else {
                    Button { Haptics.tap(); sure.toggle() } label: {
                        HStack(alignment: .top, spacing: 10) {
                            Image(systemName: sure ? "checkmark.square.fill" : "square").foregroundStyle(sure ? Color.brand : Color.inkFaint)
                            Text(t("I understand that deleting my account is permanent.")).foregroundStyle(Color.ink).multilineTextAlignment(.leading)
                        }
                        .font(.dx(14))
                    }
                    .buttonStyle(.plain)
                    ErrorText(message: error)
                    DXButton(variant: .danger, size: .lg, busy: busy, disabled: busy, action: start) { Image(systemName: "trash"); Text(t("Delete my account")) }
                }
            }
            .padding(20)
            .card()
            .padding(.top, 32)
        }
        .alert(t("Delete my account?"), isPresented: $asking) {
            Button(t("Yes, delete my account"), role: .destructive) { remove() }
            Button(t("Keep my account"), role: .cancel) {}
        } message: {
            Text(t("Your account will be closed now and you will not be able to sign in with it again."))
        }
    }

    private func start() {
        guard sure else { error = t("Please confirm that you understand."); return }
        error = ""
        asking = true
    }

    /// Archives the account on the server (api/auth.ts "delete"), then signs out here (push token and session go).
    private func remove() {
        busy = true
        Task { @MainActor in
            do {
                _ = try await API.post("auth", ["action": "delete"])
                SupportChat.shared.clear()
                router.paths = [:]
                router.tab = .home
                await store.signOut()
            } catch {
                self.error = (error as? AppError)?.message ?? t("Something went wrong. Please try again.")
            }
            busy = false
        }
    }
}
