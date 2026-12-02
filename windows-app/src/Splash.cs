using System;
using System.Drawing;
using System.Windows.Forms;

namespace NaimatTraders
{
    /// <summary>
    /// The small window the user sees while the app starts or updates, and when it
    /// cannot start: what is happening, in a sentence, with the log one click away.
    /// Closing it while the app starts only hides it; the start goes on.
    /// </summary>
    internal sealed class Splash : Form
    {
        // The logo's navy, so the window reads as part of the same app.
        private static readonly Color Navy = Color.FromArgb(2, 51, 108);
        private static readonly Color Ink = Color.FromArgb(55, 55, 55);
        private static readonly Color Problem = Color.FromArgb(160, 30, 30);

        private readonly Label message;
        private readonly ProgressBar progress;
        private readonly FlowLayoutPanel actions;

        public event EventHandler TryAgainClicked;
        public event EventHandler ShowLogClicked;

        public Splash(Icon icon)
        {
            SuspendLayout();
            Text = AppSettings.AppName;
            Icon = icon;
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.White;
            Font = new Font("Segoe UI", 9.75f);

            var logo = new PictureBox
            {
                Image = new Icon(icon, 64, 64).ToBitmap(),
                SizeMode = PictureBoxSizeMode.Zoom,
                Location = new Point(24, 24),
                Size = new Size(64, 64),
            };
            var title = new Label
            {
                Text = AppSettings.AppName,
                Font = new Font("Segoe UI Semibold", 14f),
                ForeColor = Navy,
                AutoSize = true,
                Location = new Point(102, 20),
            };
            message = new Label
            {
                ForeColor = Ink,
                AutoSize = false,
                Location = new Point(104, 56),
                Size = new Size(336, 62),
            };
            progress = new ProgressBar
            {
                Style = ProgressBarStyle.Marquee,
                MarqueeAnimationSpeed = 25,
                Location = new Point(106, 124),
                Size = new Size(330, 6),
            };
            actions = new FlowLayoutPanel
            {
                FlowDirection = FlowDirection.RightToLeft,
                Location = new Point(16, 122),
                Size = new Size(428, 38),
                Visible = false,
            };

            Button close = MakeButton("Close");
            close.Click += delegate { Close(); };
            Button showLog = MakeButton("Show log");
            showLog.Click += delegate { Raise(ShowLogClicked); };
            Button tryAgain = MakeButton("Try again");
            tryAgain.Click += delegate { Raise(TryAgainClicked); };
            // Right to left: Close sits at the far right, Try again first in reading order.
            actions.Controls.AddRange(new Control[] { close, showLog, tryAgain });

            Controls.AddRange(new Control[] { logo, title, message, progress, actions });
            AcceptButton = tryAgain;
            CancelButton = close;

            AutoScaleDimensions = new SizeF(96f, 96f);
            AutoScaleMode = AutoScaleMode.Dpi;
            ClientSize = new Size(460, 172);
            ResumeLayout(false);
            PerformLayout();
        }

        public void ShowProgress(string text)
        {
            message.ForeColor = Ink;
            message.Text = text;
            progress.Visible = true;
            actions.Visible = false;
        }

        public void ShowProblem(string text)
        {
            message.ForeColor = Problem;
            message.Text = text;
            progress.Visible = false;
            actions.Visible = true;
        }

        private static Button MakeButton(string text)
        {
            return new Button
            {
                Text = text,
                AutoSize = true,
                MinimumSize = new Size(88, 30),
                Margin = new Padding(6, 3, 0, 3),
                UseVisualStyleBackColor = true,
            };
        }

        private void Raise(EventHandler handler)
        {
            if (handler != null) handler(this, EventArgs.Empty);
        }
    }
}
