import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPage, LegalSection } from '../../components/legal-page';
import { CookieSettingsLink } from '../../components/consent-banner';
import { APP_WORDMARK, LEGAL_ADDRESS, LEGAL_OPERATOR, PRIVACY_EMAIL } from '../../lib/brand';

export const metadata: Metadata = { title: `Privacy · ${APP_WORDMARK}` };

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy policy"
      lead={`What ${APP_WORDMARK} stores about you, why, who else handles it, and how you take it with you or delete it. In short: everything is private unless you share it, we do not sell data, and we do not show advertising based on your health.`}
    >
      <LegalSection title="1. Who is responsible">
        <p>
          {LEGAL_OPERATOR}, {LEGAL_ADDRESS}, decides how your data is used. For anything about your data, write to{' '}
          <a href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a>.
        </p>
      </LegalSection>

      <LegalSection title="2. What we store">
        <ul>
          <li><strong>Your account:</strong> name, email address, a scrambled form of your password that cannot be turned back into it, and, if you sign in with Google or Apple, the identifier they give us for you. With Apple we also keep a sealed token from Apple, only so that deleting your account (or unlinking Apple) can tell Apple to end the link; if you chose Hide My Email, the address we have is Apple’s relay, which forwards our emails to you.</li>
          <li><strong>What you log:</strong> foods and meals, body weight, nutrition goals, workouts, exercises, sets and plans. This is information about your health.</li>
          <li><strong>Activity from Apple Health or Health Connect,</strong> only if you connect it in the iPhone or Android app: your steps and active energy as hourly totals, body weight readings, which become weigh-ins on days you did not weigh in yourself, and the workouts other apps saved there (kind, time, calories, distance and which app), shown in your Training. It adjusts your food targets and is shown only to you. Health data is never used for advertising, never sold and never shared. Disconnecting deletes the imported activity. So that a smart scale&apos;s weigh-in can arrive while the app is closed, your phone keeps a key that can only send health readings to your own account; disconnecting cancels it and signing out deletes it. If you switch it on, the app also saves your workouts, the weigh-ins you enter and your meals to Apple Health or Health Connect on your phone, where Apple&apos;s or Google&apos;s own privacy terms apply.</li>
          <li><strong>What you share:</strong> your profile (name, username, photo, bio, and your portal's wallpaper if you upload your own), posts, photos, short videos, comments, likes, friends, blocks and messages, with the photos and short videos you send in them (private: only the two of you can open them, each view through a link that expires; unsending one deletes it, and deleting either account deletes the conversation and its photos). Messages are stored so both people can read them; they are not end-to-end encrypted. A reaction you add to a message (one emoji) is kept with that message, shown to everyone in the chat with who gave it, and goes when you take it back, when the message is unsent or deleted, or with your account. In a group chat, everyone in the group reads its messages and photos; if you leave or delete your account, your own messages in it are deleted. If you join a challenge in a group, its members see, for each day, whether you reached the challenge’s goal (for example your own protein target) and your total, never what you ate, your targets or what you lifted; leaving the challenge takes you out of its standings. The people you have a chat with see when their last message reached your phone (“Delivered”: your app fetched your chats, or a notification of it arrived) and when you read it (“Seen”); we keep the time of each for each chat, and they go with the chat or your account. While you have the app open, the people you have a chat with see that you are online, and see when you are typing to them; this is not stored. Each can be turned off on its own in Settings → Privacy, and then you don’t see theirs either. Photos you post are re-drawn on your phone without their location; a short video you choose from your phone’s library has the place it was filmed, and its other metadata, removed on your phone before it is sent.</li>
          <li><strong>A creator application,</strong> only if you apply to our creator program (on the Creators page): the name you give, your Instagram, TikTok or YouTube handles, the name or email you use on Trybe, your note, and our answer (approved, declined or ended, with any reason we give, and when Plus given to you as a creator ends). We also note which Trybe creator you are: chosen by us, matched automatically when exactly one creator in our Trybe program has the name you applied with or one of your Instagram or TikTok handles on their Trybe profile, or found from a link code you paste. When it was not us, we also keep Trybe&rsquo;s name for that creator, when you were linked, what matched (or the code you pasted), and how many times you tried a code that day; if we unlink a Trybe creator from you, we keep which one, so it is not linked again. An approved creator gets a bio link, lifeportal.one/c/ and a name: your username unless you change it (once); a name you change away from keeps working, and is kept, for 90 days. It is kept until you delete your account, is included when you download your data, and is deleted with your account, together with the Plus it gave you.</li>
          <li><strong>Pages you follow and pages you manage:</strong> which pages you follow, and for a page you created or help run, its profile, posts, messages, who manages it and the invitations to help run it. A page’s follower count is shown; the list of who follows it is not shown to anyone, including the page. A page may follow you: it then sees your public posts in its feed, which it could already open, and nothing else.</li>
          <li><strong>Your meal scans:</strong> each meal photo you have read by the AI, with a small copy of it, kept for 90 days in private storage that only you can open (each view uses a link that expires), then deleted; and what the AI saw, your answers to its questions and which foods you logged from it, kept until you delete the scan. Deleting a scan or your account deletes its photos too.</li>
          <li><strong>Your workout photos:</strong> a photo you add to a workout, re-drawn on your phone without its location, with a small copy, kept in private storage that only you can open (each view uses a link that expires) until you remove it, delete the workout or delete your account. It is never shown on your portal. If you post the workout with its photo, the post gets its own copy, like any post photo.</li>
          <li><strong>Photos of your receipts,</strong> if you add them to a payment in the Money part: re-drawn on your phone without their location, with the products and prices read from them or typed in. Only you can see them. They are deleted when you remove the receipt, the payment or your account.</li>
          <li><strong>Your progress photos,</strong> if you agree to them first: photos of your body you take to see your progress, re-drawn on your phone without their location, with a small copy, the day and the angle you chose, how the phone was held, and where the joints are in the photo (so two photos can be lined up). They are health information: kept in private storage that only you can open (each view uses a link that expires), never shown to another person, never on your portal and never in a post, until you delete them or your account; an AI company sees one only when you ask for it and agree (below). Lining photos up, cutting out a background and the automatic shutter are done on your own device. On Android the automatic shutter uses Google&apos;s ML Kit, which reads the picture on the phone and may tell Google how it runs (such as the phone&apos;s model and the speed), never the picture.</li>
          <li><strong>Your AI chat,</strong> if you use it: the messages, a summary of older ones, photos you add (kept 90 days in private storage only you can open, then deleted), the foods it proposed to log, and the facts it remembers about you, which you see and can delete in the chat. Clearing the conversation deletes the messages; deleting your account deletes all of it.</li>
          <li><strong>Your plan and your AI use:</strong> whether you are on Free, Plus or the free week and until when, and if you pay, which customer and subscription at our reseller are yours and their state (or, if you subscribed in the iPhone or Android app, which store, which plan, whether it renews and until when), and for each month how many meal photos and AI messages you used, what they cost us, and how many items you corrected when you logged a guess (counts only, never the foods); how many photos the AI read for you each day; and the time of each photo it read, kept for two hours and then deleted. We use these counts to keep the AI&rsquo;s limits and to prevent abuse: very rapid use is briefly slowed, and an unusually large number of photos in one day pauses photos until the next day. That account and that day&rsquo;s count are shown to the app&rsquo;s administrator. Nothing else is decided about you automatically. Deleting your account removes them.</li>
          <li><strong>A verification request,</strong> if you ask for the verified mark: the name you are known by, the links you give to show the account is yours, any note you add, and what was decided. We do not ask for or keep identity documents. Deleted with your account, or when you withdraw it.</li>
          <li><strong>Your payments,</strong> if you switch on the Money part and set up capture on your phone: the texts your bank sends you and your phone&rsquo;s payment notifications, with the amount, shop and card&rsquo;s last four digits read from them, and other texts from your bank such as declined payments. Texts we recognise as holding a sign-in code are not stored. Older bank messages you paste in are kept the same way. Kept until you delete them or your account.</li>
          <li><strong>Anything else you enter</strong> in a part of the app you switched on.</li>
          <li><strong>A sign-up not yet finished:</strong> the name, email address and scrambled password you entered (and, if you came through a creator&rsquo;s link, that link&rsquo;s video code and when you opened it; if you accepted the marketing cookie, also the visitor ID; both described in section 3), with the code we emailed you (also scrambled), kept for 30 minutes until you type the code, then deleted. No account exists until then. If the address already has an account, we keep nothing and email its owner instead.</li>
          <li><strong>Sign-in and safety records:</strong> the devices signed in to your account, and a log of sign-in events (for example a failed password) kept for 90 days. It holds a scrambled form of the internet address, never the address itself.</li>
          <li><strong>Notification details,</strong> if you allow notifications: the address your phone or browser gives us to deliver them, and, if you manage pages, which of them that device is using the app as.</li>
        </ul>
        <p>
          When a barcode is scanned and the food is not already in that person&apos;s own foods, we add one to a daily
          total of barcodes our food database knew or did not know, and keep the barcodes it did not know with how many
          times each was scanned, so we can add those products. Neither says who scanned. Both are kept for about a year.
        </p>
        <p>
          We run no third-party analytics, and the only cookie that is not needed to run the site is the optional marketing cookie in section 3, set only if you agree. On the website we count
          views of the public pages (the home page, pricing, sign-in and sign-up, support, the legal pages, portals and
          shared posts) to see where visitors come from and where signing up stops: each view adds one to a daily
          total for that page and, for the first page of a visit, for the kind of site you came from (a search engine,
          a social network, a messenger, an app store, another site, or none). Nothing else is kept: no cookie, no
          address, no browser details, no link you came from, and nothing that connects a view to you or to an
          account. The app&apos;s own screens and the iPhone and Android apps are not counted. The totals are kept
          for about 13 months. If the link you arrived by carried campaign tags (for example from one of our ads),
          the campaign&apos;s name is counted the same way. A view of a creator&apos;s link (lifeportal.one/join with a
          video code) is also counted for that video&apos;s code, the same way and whatever you choose about
          cookies (and, apart, how many of those came through the creator&rsquo;s bio link): a daily total per video, so we can see how each creator&apos;s video does. Those totals hold
          nothing about who opened the link and are kept for as long as we work with creators. When you create an account, we keep with it where that
          visit came from: the kind of site and the campaign tags, never the address or anything else. We use it
          only to count which of our ads and channels bring people who stay; it is never shown to anyone and is
          deleted with your account. If you sign up with Google or Apple, it waits in that browser tab while you
          sign in and is removed straight after. The app keeps one cookie
          that holds your sign-in. On your own device it also keeps a copy of your recent food, training and your own
          posts, so it works without a connection, and, so that it opens at once, the Home you saw last: your Food and
          Training widgets and the newest posts of your feed, which can include posts by friends and pages that you could
          already see. That copy is replaced by the fresh one every time the app opens. In the iPhone and Android
          app it keeps more, so that what you have already seen opens without a connection: the Training, Food and
          social screens you visited, including posts, profiles, comments and chats of other people that you could
          already see, and the photos in them (your feed only as far as you scrolled since you last refreshed it). It
          also keeps your own portal wallpaper, if you uploaded one. This stays inside the app&apos;s own storage on your
          phone, which the phone itself encrypts, at most about 800 screens and 500 photos, the least recently seen
          going first; nothing about money, work or your settings is kept. Signing out or deleting your account
          removes all of it. So that changes you made without a connection are sent even while the app is closed,
          the app gives your phone a key that can only send those changes (food, training and social), only for the
          sign-in it came from; signing out, signing out everywhere or changing your password ends it. If you add a
          LifePortal widget to your home screen or lock screen, the app gives it today&apos;s calories and protein,
          your logging streak, this week&apos;s workouts and your next planned workout, kept with the app on your
          phone; the widget shows them wherever you put it, the lock screen included, and signing out clears them.
        </p>
        <p>
          If you import workouts from another app (Liftoff, Strong or Hevy), the file you choose is read on your
          device and is not uploaded or kept; only the workouts in it are saved to your history, like any other
          workout, and deleted with your account.
          Our error log and usage counters hold no person: a scrubbed error message, the kind of page, and a count.
          When you report a problem or send an idea (by shaking your phone or from Menu), we keep what you wrote with
          your account, and where you were: the screen (without the ids in its address), its size, the light or dark
          theme, whether you used the installed app, and your browser. If you choose “Include screenshot”, we also keep a
          picture of the screen behind the report, with whatever it shows; you see it before you send it, and it stays in
          private storage. Only we read a report, to fix and improve the app; it is deleted with your account. You can turn the shake off in the report sheet.
          If you turn on “Let people find me”, your portal’s address (lifeportal.one/@your-username) also shows people
          without an account your name, photo, bio, wallpaper, what you made public and your two newest public posts; nothing
          else. A page’s portal is always open this way.
          When you see a page’s post, the page’s managers see one more view on it. We keep only a count per post and
          day; to count you once a day we keep a coded key made from your account, the post and the day, which
          cannot be read without our server’s secret and is deleted after two days.
        </p>
      </LegalSection>

      <LegalSection title="3. Cookies and similar storage" id="cookies">
        <p>
          <strong>Necessary storage</strong> needs no choice, because the site cannot work without it: the cookie and
          device storage that keep you signed in, your settings on this device (such as light or dark mode), the
          offline copy described above, and the record of your cookie choice itself. None of it is used to follow you
          or for advertising.
        </p>
        <p>
          <strong>The marketing cookie is optional.</strong> When a creator we work with links to {APP_WORDMARK}, we
          credit (and pay) them for the people they send. For that, our creator-marketing partner{' '}
          <strong>Trybe</strong> runs a small script from our own address (track.lifeportal.one) on the public pages
          of the website only (the home page, pricing, sign-in, sign-up and the creator pages), and only after you
          choose &ldquo;Accept&rdquo;. It records a random visitor ID tied to the creator link you arrived from, so the
          right creator is credited. It never runs on the
          screens you see once signed in, never in the iPhone or Android app, and never receives what you log.
        </p>
        <p>
          <strong>If you then create an account</strong> (on the website, with that choice made), we keep that
          visitor ID on your account. For your first 12 months of Plus payments, on the web or in the iPhone app, our
          server tells Trybe the amount, currency and time of each payment and of any refund, with that ID, so the
          creator who sent you can be paid. Never your name, email address, account or any health information. The
          ID is never shown to anyone, cannot be changed afterwards, and is deleted with your account, together
          with the payments waiting to be reported.
        </p>
        <p>
          <strong>Which creator&rsquo;s link you came from.</strong> If you sign up through a creator&rsquo;s link
          (lifeportal.one/join with a video code), we keep that link&rsquo;s video code and the time you opened it with your
          account (and, if you came through the creator&rsquo;s bio link, lifeportal.one/c/ and a name, that fact), to pay the creator, whether or not you accept the marketing cookie. Like a referral code you type
          in, it travels in the link&rsquo;s address and goes with your sign-up (with Google or Apple, our server holds it
          for the few minutes the sign-in takes); no cookie is set and nothing is stored on your device for it without
          your consent. If you chose &ldquo;Accept&rdquo;, your device also keeps the code and the time until you create
          an account, so the link still counts if you sign up later (a later creator link replaces it; choosing
          &ldquo;Only necessary&rdquo; deletes it). Trybe only credits a creator for payments made within 7 days of the
          click, and only with its visitor ID, so we use the code to work out what we still owe that creator for your
          Plus payments in your first 12 months and pay it to them through Trybe as a bonus. Without the visitor ID
          Trybe hears nothing of your payments, so the bonus covers all of them; for that we keep the amount, currency
          and time of each Plus payment and refund in those 12 months, which never leave our server and are deleted
          with your account. The bonus names no one: Trybe and the creator
          learn an amount, never your name, email address, account or anything you log. If you open a creator&rsquo;s
          link again while signed in (with the same choice made), we also keep that code and the time, at most 20 of
          them and none older than about 13 months, so that a payment Trybe already credits to that creator is not
          paid again as a bonus. The codes and times are never shown to anyone and are deleted with your account. Our record of the bonuses we
          sent (the creator, the amount and which payments it covered, without your account) is kept so a creator is
          never paid twice. A creator sees, for each of their own videos, how many people opened its link, signed up,
          started a trial and paid, and the bonus amounts owed and sent to them: counts and amounts only, never who,
          even when the numbers are small. Their videos&rsquo; pictures, and a video they choose to play, load
          straight from Trybe&rsquo;s servers, so Trybe sees that device&rsquo;s internet address as any website
          would; the link to a video is fetched fresh each time and kept nowhere.
        </p>
        <p>
          On your first visit to a public page we ask, with two equal choices: &ldquo;Accept&rdquo; and &ldquo;Only
          necessary&rdquo;. Your choice is kept on your device only, for a year, and then asked again. You can change it
          at any time with <CookieSettingsLink className="text-accent underline underline-offset-2" />, also at the
          foot of the public pages; choosing &ldquo;Only necessary&rdquo; stops the marketing cookie from then on.
        </p>
      </LegalSection>

      <LegalSection title="4. Why, and on what legal ground">
        <ul>
          <li><strong>To run the app for you</strong> (your account, your records, what you share): this is the service you asked for when you created an account.</li>
          <li><strong>Health information</strong> (food, weight, training, Apple Health activity): on your explicit consent, which you give when you create your account and can withdraw at any time by deleting what you entered or your account.</li>
          <li><strong>Keeping accounts and people safe</strong> (sign-in records, limits on repeated attempts, limits on very rapid use of the AI, checking photos, reviewing reports): our legitimate interest in a safe service, and our legal duties.</li>
          <li><strong>The marketing cookie</strong> (section 3): only on your consent, which you can withdraw at any time with Cookie settings.</li>
          <li><strong>Paying the creator whose link you signed up through</strong> (the link&rsquo;s video code and when you opened it, and, without the marketing cookie, your Plus payments in your first 12 months; section 3): our legitimate interest in paying the creators who bring people to us, like a referral code you type in. No cookie or device storage is used for it without your consent.</li>
          <li><strong>Emails about your account</strong> (confirming your address, resetting a password, a notice that your account was deleted or suspended, or that a post of yours was removed): part of running the account. We send no marketing email.</li>
        </ul>
      </LegalSection>

      <LegalSection title="5. Who can see what">
        <ul>
          <li><strong>Private is the default.</strong> What you log is seen by you alone until you choose otherwise.</li>
          <li>For each post you choose who sees it: only you, your friends, everyone in {APP_WORDMARK}, or the people you send its link to. You can change that or delete the post.</li>
          <li>You choose in Privacy and sharing which parts of your tracking friends or others may see, and whether people who are not your friends can find you.</li>
          <li>A food you mark as public can be found and copied by other members, without your name.</li>
          <li><strong>Your wishlist</strong>, if you use it: you choose who sees the list and each wish (only you, your friends, or every member; never people without an account). Someone who reserves a wish with their name is shown to everyone who can see that wish, you included; an anonymous reservation shows nobody&rsquo;s name (the wisher sees the day it was picked for, not who) until its day has passed: then the wisher, and only the wisher, sees who gave it, or who picked that day and let it pass. People giving one gift together see each other, what each said they would put in and, if one of them starts it, a chat of the group; the wisher does not see that the group can be joined. When you add a shop&rsquo;s link, our server opens that page once to read its name, price and picture: the shop sees our server, not you. If the shop turns our server away, the app on your phone reads the page and its picture itself, as when you opened it, and then the shop sees your phone; nothing more is sent to us than the photo you save. A wish&rsquo;s picture, the shop&rsquo;s or a photo you add, is kept as our own copy in the same private storage as your other photos, shown only to people who can see the wish, and deleted with the wish or your account.</li>
          <li><strong>A page</strong> is public: its profile and public posts can be seen by every member. Other members are not shown who manages a page; we know, and our reviewer can see it. A message you send to a page is read by whoever manages it.</li>
          <li><strong>The app’s administrator</strong> can see the email address you sign in with and whether you sign in with a password, Google or Apple, to help with your account. If you ask us to, they can set a temporary password for you: you are then signed out on every device and emailed about it, and it is recorded in your account’s security log. They cannot see your password.</li>
          <li><strong>A creator application</strong> is seen only by the app&rsquo;s administrator, who reviews it.</li>
          <li><strong>A verification request</strong> is seen only by the app’s administrator, who reviews it. The verified mark itself is shown beside your name wherever your name is shown.</li>
          <li><strong>Our reviewer</strong> can see a post that was reported or that the automatic check flagged, whatever audience you chose, to decide whether it breaks the <Link href="/rules">Community Rules</Link>. Nobody on our side reads your records or messages otherwise.</li>
        </ul>
      </LegalSection>

      <LegalSection title="6. Other companies that handle your data for us">
        <p>They act on our instructions and only for the purpose named.</p>
        <ul>
          <li><strong>MongoDB Atlas</strong>: the database where your records are kept.</li>
          <li><strong>Render</strong> and <strong>Vercel</strong>: the servers that run the app.</li>
          <li><strong>Cloudflare (R2)</strong>: storage for photos and videos. Files are private; each view uses a link that expires.</li>
          <li><strong>Paddle</strong> (Paddle.com): only if you buy Plus or coach credits on the web. Paddle is our reseller and the seller of record: it takes your payment, keeps the subscription, sends receipts and handles tax, and receives your name, email, country and payment details for that, as the seller under its own privacy notice. We send it only your account number (so the payment can be matched to you) and receive from it whether your subscription is active and until when. Your card details never reach us. Paddle keeps payment records as the law requires, also after you delete your account; deleting your account cancels the subscription first.</li>
          <li><strong>Apple and Google, through RevenueCat</strong>: only if you buy Plus or coach credits inside the iPhone or Android app. The App Store or Google Play takes the payment and keeps the subscription under its own terms and privacy policy; we never see your payment details. <strong>RevenueCat</strong> (RevenueCat, Inc., in the United States, under the European Commission's standard contractual clauses) checks the store's receipts for us: the app gives it your account number, and it receives from the store and your phone the purchase records, your store's country and currency, and the phone's model, system and app version. We receive from it only whether your subscription is active, its plan and until when. When you delete your account we ask RevenueCat to delete what it holds about you; the store keeps its own payment records as the law requires. For coach credits bought on the web or in an app, we keep how many, when, and the store’s or Paddle’s purchase number, so each purchase counts once; that record is deleted with your account.</li>
          <li><strong>Trybe</strong> (our creator-marketing partner, which pays the creators): only if you accept the marketing cookie (section 3), on the public pages of the website, to credit the creator whose link brought you. It receives a random visitor ID and the creator link you arrived from. Bonuses we pay a creator through Trybe for payments it does not credit itself carry only an amount (section 3), whatever you chose about cookies. If you then create an account, it also receives from our server, for your first 12 months of Plus payments, the amount, currency and time of each payment and of any refund, with that visitor ID; not your name, email, account or anything you log. <strong>If you are one of our creators</strong>, we do not send Trybe anything about you: our server reads from Trybe your creator figures (earnings, sales and sign-ups credited to your link, the videos you submitted), so we can see what we pay you in commission; they are shown only to the app&rsquo;s administrator, kept for a few minutes at most, and not stored.</li>
          <li><strong>Resend</strong>: delivers the emails about your account, so it receives your email address and the message.</li>
          <li><strong>OpenAI</strong>: checks photos and video stills that <em>other people can see</em>, and profile photos and portal wallpapers, for nudity, graphic violence and self-harm before they are shown. It receives an expiring link to the picture and nothing else: not your name, your account or your text. A private post is never sent.</li>
          <li><strong>Microsoft</strong> (PhotoDNA): the same photos are compared with the databases of known child sexual abuse material kept by child-protection organisations. Microsoft never receives the photo: our server turns it into a short fingerprint that cannot be turned back into a picture, and only that is sent, with nothing about you. If a photo matches, it is hidden from everyone, the account is suspended, and the match is reported to the authorities, as the Community Rules say. Photos and video stills you send in chats may be compared the same way, and only that way: nothing else about your chats is checked or judged.</li>
          <li><strong>Anthropic</strong> or <strong>OpenAI</strong> (whichever the meal guess uses at the time): only when you take a photo of a meal and choose to have it read. The photo, re-drawn on your phone without its location, is sent to recognise the food and estimate amounts; nothing else about you is sent. They do not keep it for us: we keep it ourselves, in your own scans (below). A photo of a nutrition label or of what is left on a plate is sent the same way and not kept by anyone. You are asked the first time, naming the company. The same applies to a photo of a nutrition label you choose to have read.</li>
          <li><strong>Anthropic</strong> or <strong>OpenAI</strong> (whichever the AI chat uses at the time): only if you use the AI chat and agree first. Each message goes with what the AI needs to answer it: your targets and goal, what you logged (today, and other days when it looks them up), your weigh-ins when it looks them up, a line about your training (workouts this week, your plans' names), and when it looks them up your workouts with their sets, an exercise's history, records and strength rank, and the exercises and foods it searches to propose a plan; recent messages of the conversation, a summary of older ones, the facts it remembers, and a photo when you add one (or when it looks again at one of your scans or photos). On Plus, the weekly look-back sends the same once a week on Monday morning without you writing anything (the coach looks at your past week: weigh-ins, what you logged against your targets, your plans and workouts); you can turn it off in the chat. Not your name, email or account. They do not train on it; they may keep it for a limited time for safety checks, under their own terms. On Plus the coach may also search the web, through the same company's search, for what your data cannot answer (a restaurant's menu, a product's nutrition, a new study): it writes each search as a general question, without your name or anything about you, and the pages it used are listed under its answer.</li>
          <li><strong>Google</strong>: only if you choose to sign in with Google.</li>
          <li><strong>Apple</strong>: only if you choose to sign in with Apple. When you delete your account, we tell Apple to end the link. Apple tells us when you stop using Sign in with Apple for LifePortal (we sign you out everywhere) or delete your Apple account; if Apple was your only way to sign in, your LifePortal account is then deleted with everything in it, as if you had asked, because nobody could reach it again.</li>
          <li><strong>Google Firebase Crashlytics</strong>: when the Android app crashes, a crash report goes to it so we can fix the cause: where in the app's code it failed, the phone model and Android version, the app's version, and a random number for this installation. Not your name, email, account or anything you entered. Google keeps reports for 90 days.</li>
          <li><strong>Apple and Google push services</strong>: only if you allow notifications, to deliver them to your device. In a browser the notification is encrypted for your device on our server, so the push service cannot read it. In the Android app it goes through Google’s Firebase Cloud Messaging, and in the iPhone app through Apple’s Push Notification service; either carries the notification’s text (who did what, and a preview of a comment or message only if you turned previews on), the number on the app’s icon and the address of your phone it gives us; not your email, and never your food, weight or money.</li>
          <li><strong>Anthropic</strong>: only if you use the Money part and tap &ldquo;Let the AI sort them&rdquo;. It then receives the shops of all your recorded card payments once, and each new shop when its first payment arrives, until you turn it off on the same screen. For each shop: its name, how many payments, how much in all, the first and last day, and the categories you gave it; with the names of your categories and bills, and the names you gave for who or what a payment was for, such as a person, a car or an app. Not your transfers or whom they were with, your name, email, account, card number, balances or the bank&rsquo;s texts. They do not train on it; they may keep it for a limited time for safety checks, under their own terms. The answers are kept with your account until you delete it.</li>
          <li><strong>Anthropic</strong>: only if you use the Money part, allow your receipts to be read, and tap to read one. It receives the photos of that receipt and the names of your categories. A receipt can itself show a name, the shop, the time or the last digits of a card. Not the payment, your other payments, your name, email or account. They do not train on it; they may keep it for a limited time for safety checks, under their own terms. You can take the permission back on the same screen.</li>
          <li><strong>Anthropic</strong>: only if you use the Money part, tap Allow in the Money coach, and ask it something. Each question goes with your account balances, income, bills, debts, savings pots, stocks total and payday plan, with the names you gave them, the recent messages of that chat, and, when the coach looks it up, what you spent by category, by who or what it was for (the names you gave, people included) and by shop, your subscriptions, or single payments with their day, shop and amount and what each was for. Not your name, email, account, card numbers, the bank&rsquo;s texts, or who a transfer was with. They do not train on it; they may keep it for a limited time for safety checks, under their own terms. We keep the chat with your account until you delete it, and you can take the permission back on the same screen.</li>
          <li><strong>Anthropic</strong> or <strong>OpenAI</strong> (whichever reads photos at the time): only if you are on paid Plus and ask for two of your progress photos to be compared, agreeing each time to the company named. The two photos are sent once; not your name, email or account. They do not keep them for us and do not train on them. The answer (estimates in words) is kept with your progress photos and deleted with either photo.</li>
          <li><strong>Anthropic</strong> or <strong>OpenAI</strong> (whichever reads photos at the time): only if you are on paid Plus, tap Allow in the AI chat for the company named, and then ask the coach about your body or progress. Up to four of your progress photos at a time are sent, with the day and angle of each and what the coach is looking for; not your name, email or account. They do not keep them for us and do not train on them. The coach&apos;s answer (in words) is part of your chat. The coach never looks on its own or in the weekly look-back, and you can turn this off in the chat, under &ldquo;What the AI remembers&rdquo;.</li>
          <li><strong>NCMEC and the police</strong>: only if something posted or sent appears to sexually abuse or exploit a child. We keep it hidden, keep it and the account's details (name, username, email, when it was posted) for 90 days, or longer if the authorities ask, and report them to the US National Center for Missing &amp; Exploited Children (NCMEC), which passes reports to the police of the country concerned, and to Georgia's Ministry of Internal Affairs. The account is closed.</li>
          <li><strong>Open Food Facts</strong>: when you search for a food or scan a barcode and our own food database does not have it, the words you typed or the barcode are looked up there, from our server. Nothing about you is sent. What it returns, product photos included, is fetched by our server and kept in our shared food database, which holds no account; your phone never loads anything from Open Food Facts.</li>
        </ul>
        <p>
          Some of these companies store or process data in the European Union and the United States. Where data leaves
          your country, it does so under the safeguards the law requires, such as standard contractual clauses.
        </p>
        <p>
          If you connect an AI assistant or another app to your account, it reads what you allow it to. That is your
          choice, you can end it in the app, and its provider’s own privacy policy applies to what it does with it.
        </p>
        <p>
          If you also let an assistant manage your pages, it reads what a page can see (public posts, the comments on
          them, profiles, and messages sent to the page) and acts as the page. We keep a list of what it did as each
          page (the time, the kind of action and what it was done to, never the text), which the page’s managers can
          read; it is kept for 90 days and deleted with the page. What an assistant asks to be done later (a post or a comment and its
          time) is kept until it is done and for a week after.
        </p>
      </LegalSection>

      <LegalSection title="7. What we never do">
        <ul>
          <li>We do not sell or rent your data.</li>
          <li>We do not show advertising based on your health information, and we do not let anyone target you by it.</li>
          <li>We do not use what you log to train AI models.</li>
        </ul>
      </LegalSection>

      <LegalSection title="8. How long we keep it">
        <ul>
          <li>Your records stay until you delete them or your account.</li>
          <li><strong>Deleting your account deletes everything at once:</strong> your records, posts, photos, comments, likes and messages, including conversations you were in. We keep no copy and there is no waiting period.</li>
          <li>A Plus subscription bought in the iPhone or Android app is billed by Apple or Google, and only you can cancel it there: deleting your account does not stop it, so cancel it first (the deletion page reminds you).</li>
          <li>What other people already saved from your posts (a food, an exercise, a plan) stays with them, without your name.</li>
          <li>Backups made by our database provider expire on its schedule, within weeks.</li>
          <li>Sign-in records are kept 90 days.</li>
        </ul>
      </LegalSection>

      <LegalSection title="9. Your rights">
        <ul>
          <li><strong>See and take your data:</strong> Menu → Your data and account → Download your data gives you everything as one file.</li>
          <li><strong>Correct it:</strong> edit it in the app.</li>
          <li><strong>Delete it:</strong> delete single records in the app, or the whole account on the same page.</li>
          <li><strong>Withdraw consent or object:</strong> stop sharing in Privacy and sharing, switch off notifications, disconnect an assistant, or delete your account.</li>
          <li>For anything the app does not let you do yourself, write to <a href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a>. We answer within a month.</li>
          <li>You may complain to the data protection authority where you live. Ours is the Personal Data Protection Service of Georgia.</li>
        </ul>
      </LegalSection>

      <LegalSection title="10. Children">
        <p>
          {APP_WORDMARK} is for people aged 16 and over. If you believe a younger person has an account, tell us and we
          will delete it.
        </p>
      </LegalSection>

      <LegalSection title="11. Security">
        <p>
          Connections are encrypted, passwords are stored only in scrambled form, every request is checked against a
          live sign-in, and you can see and sign out your devices in Sign-in &amp; security. No service is perfectly
          safe: use a password you use nowhere else, and tell us at once if you think your account was used by someone
          else.
        </p>
      </LegalSection>

      <LegalSection title="12. Changes">
        <p>
          When this policy changes in a way that matters, we say so in the app or by email before it takes effect, and
          the date at the top changes.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
