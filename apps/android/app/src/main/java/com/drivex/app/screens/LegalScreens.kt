package com.drivex.app.screens

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckBox
import androidx.compose.material.icons.filled.CheckBoxOutlineBlank
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.TextButton
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.runtime.CompositionLocalProvider
import com.drivex.app.core.Api
import com.drivex.app.core.AppError
import com.drivex.app.core.DX
import com.drivex.app.core.I18n
import com.drivex.app.core.J
import com.drivex.app.core.dx
import com.drivex.app.core.t
import com.drivex.app.data.AppStore
import com.drivex.app.ui.BackBar
import com.drivex.app.ui.Router
import kotlinx.coroutines.launch
import com.drivex.app.ui.DXButton
import com.drivex.app.ui.ErrorText
import com.drivex.app.ui.PageScroll
import com.drivex.app.ui.Size
import com.drivex.app.ui.Variant
import com.drivex.app.ui.appear
import com.drivex.app.ui.card

/** Terms, privacy policy and account deletion: the site's texts (assets/content/legal.json, from src/content/legal.ts). */
private object Legal {
    private var all: J? = null
    fun doc(context: Context, id: String): J {
        val docs = all ?: J.parse(context.assets.open("content/legal.json").bufferedReader().use { it.readText() }).also { all = it }
        val d = docs[id][I18n.lang.name]
        return if (d.isNull) docs[id]["en"] else d
    }
}

@Composable
private fun LegalBody(doc: J) {
    SelectionContainer {
        Column(Modifier.fillMaxWidth().appear(), verticalArrangement = Arrangement.spacedBy(24.dp)) {
            Text(doc["updated"].string ?: "", style = dx(14.sp), color = DX.inkFaint)
            Text(doc["intro"].string ?: "", style = dx(15.sp).copy(lineHeight = 23.sp), color = DX.ink)
            doc["sections"].array.forEach { s ->
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(s["h"].string ?: "", style = dx(18.sp, FontWeight.SemiBold), color = DX.ink)
                    s["p"].array.mapNotNull { it.string }.forEach { line ->
                        if (line.startsWith("• ")) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Box(Modifier.padding(top = 9.dp).size(6.dp).clip(CircleShape).background(DX.brand))
                            Text(line.drop(2), style = dx(15.sp).copy(lineHeight = 23.sp), color = DX.inkMuted)
                        } else Text(line, style = dx(15.sp).copy(lineHeight = 23.sp), color = DX.inkMuted)
                    }
                }
            }
        }
    }
}

/** Terms or privacy policy. They open without signing in too, from the sign-in page. */
@Composable
fun LegalScreen(id: String, onBack: () -> Unit) {
    val doc = Legal.doc(LocalContext.current, id)
    Column(Modifier.fillMaxSize().background(DX.bg)) {
        BackBar(doc["title"].string ?: "", onBack)
        PageScroll(Modifier.weight(1f), bottom = 40) { LegalBody(doc) }
    }
}

/** The account deletion page, with a request form sent by email or WhatsApp (nothing is deleted from the app itself). */
@Composable
fun DeleteAccountScreen(onBack: () -> Unit) {
    val context = LocalContext.current
    val doc = Legal.doc(context, "delete")
    val scope = rememberCoroutineScope()
    var sure by remember { mutableStateOf(false) }
    var asking by remember { mutableStateOf(false) } // second confirmation
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }

    // Archives the account on the server (api/auth.ts "delete"), then signs out on this phone (push token and session go).
    fun remove() {
        busy = true; error = ""
        scope.launch {
            try {
                Api.post("auth", mapOf("action" to "delete"))
                asking = false
                SupportChat.messages.clear(); Router.reset()
                AppStore.signOut()
            } catch (e: Exception) {
                error = (e as? AppError)?.message ?: t("Something went wrong. Please try again."); asking = false
            } finally { busy = false }
        }
    }

    Column(Modifier.fillMaxSize().background(DX.bg)) {
        BackBar(doc["title"].string ?: t("Delete my account"), onBack)
        PageScroll(Modifier.weight(1f), bottom = 40) {
            LegalBody(doc)
            Column(Modifier.padding(top = 32.dp).fillMaxWidth().card().padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (AppStore.user == null) {
                    Text(t("Sign in to the app with your mobile number, then open this page to delete your account."), style = dx(14.sp), color = DX.ink)
                } else {
                    Row(Modifier.clickable(role = Role.Checkbox) { sure = !sure }, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Icon(if (sure) Icons.Filled.CheckBox else Icons.Filled.CheckBoxOutlineBlank, null, tint = if (sure) DX.brand else DX.inkFaint)
                        Text(t("I understand that deleting my account is permanent."), style = dx(14.sp), color = DX.ink)
                    }
                    ErrorText(error)
                    DXButton(t("Delete my account"), {
                        if (!sure) error = t("Please confirm that you understand.") else { error = ""; asking = true }
                    }, variant = Variant.Danger, size = Size.Lg) { Icon(Icons.Outlined.Delete, null, Modifier.size(20.dp)) }
                }
            }
        }
    }
    if (asking) AlertDialog(
        onDismissRequest = { if (!busy) asking = false },
        confirmButton = { TextButton({ remove() }, enabled = !busy) { Text(if (busy) t("Deleting…") else t("Yes, delete my account"), color = DX.danger) } },
        dismissButton = { TextButton({ asking = false }, enabled = !busy) { Text(t("Keep my account"), color = DX.ink) } },
        title = { Text(t("Delete my account?")) },
        text = { Text(t("Your account will be closed now and you will not be able to sign in with it again.")) }, containerColor = Color.White,
    )
}

