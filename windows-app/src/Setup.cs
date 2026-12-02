using System;
using System.Collections.Generic;
using System.Text;
using System.Windows.Forms;

namespace NaimatTraders
{
    /// <summary>What `--install` and `--uninstall` change on this PC, and nothing more.</summary>
    internal static class Setup
    {
        private const string Description = "Naimat Traders: sales, stock, customers and payments";

        /// <summary>Desktop and Start menu icons, Start with Windows on, and the old .bat out of Startup if the user agrees.</summary>
        public static bool Install(AppSettings settings)
        {
            try
            {
                Shortcuts.Create(Shortcuts.Desktop, settings.ExePath, Description);
                Shortcuts.Create(Shortcuts.StartMenu, settings.ExePath, Description);
                StartupEntry.Enable(settings.ExePath);
            }
            catch (Exception error)
            {
                MessageBox.Show("The icons could not be added: " + error.Message, AppSettings.AppName, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return false;
            }
            OfferToRemoveOldStartScript(settings);
            return true;
        }

        public static int Uninstall(AppSettings settings)
        {
            try
            {
                Shortcuts.Delete(Shortcuts.Desktop);
                Shortcuts.Delete(Shortcuts.StartMenu);
                StartupEntry.Disable();
            }
            catch (Exception error)
            {
                MessageBox.Show("Naimat Traders could not be removed: " + error.Message, AppSettings.AppName, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return 1;
            }
            MessageBox.Show(
                "Naimat Traders was removed from the Desktop, the Start menu and Startup.\n\n" +
                "Its folder and the shop's data are untouched. A taskbar pin is removed by right-clicking it.",
                AppSettings.AppName, MessageBoxButtons.OK, MessageBoxIcon.Information);
            return 0;
        }

        /// <summary>
        /// The old .bat in Startup would start the development servers on the same
        /// port at every sign-in, and one of the two would fail. Only the Startup
        /// entry is removed, with the user's yes; the .bat stays for development.
        /// </summary>
        private static void OfferToRemoveOldStartScript(AppSettings settings)
        {
            List<StartupItem> items = Shortcuts.OldStartScriptEntries(settings.OldStartScript);
            if (items.Count == 0) return;

            var list = new StringBuilder();
            foreach (StartupItem item in items) list.AppendLine("    " + item.Description);
            DialogResult answer = MessageBox.Show(
                "Windows also opens the old window (naimat-traders-sales-app.bat) when you sign in:\n\n" + list +
                "\nIt uses the same address as the new app, so only one of the two would start. Remove the old one from Startup?\n\n" +
                "(The .bat file itself stays, for development.)",
                AppSettings.AppName, MessageBoxButtons.YesNo, MessageBoxIcon.Question);
            if (answer != DialogResult.Yes) return;

            foreach (StartupItem item in items)
            {
                try
                {
                    item.Remove();
                }
                catch (Exception error)
                {
                    MessageBox.Show("Could not remove " + item.Description + ": " + error.Message, AppSettings.AppName, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                }
            }
        }
    }
}
