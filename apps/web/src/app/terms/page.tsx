import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPage, LegalSection } from '../../components/legal-page';
import { APP_WORDMARK, LEGAL_ADDRESS, LEGAL_OPERATOR, SUPPORT_EMAIL } from '../../lib/brand';

export const metadata: Metadata = { title: `Terms · ${APP_WORDMARK}` };

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of use"
      lead={`These are the rules between you and ${APP_WORDMARK}. Creating an account means you accept them, together with the Privacy Policy and the Community Rules.`}
    >
      <LegalSection title="1. Who we are">
        <p>
          {APP_WORDMARK} is run by {LEGAL_OPERATOR}, {LEGAL_ADDRESS}. You can reach us at{' '}
          <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
        </p>
      </LegalSection>

      <LegalSection title="2. Your account">
        <ul>
          <li>You must be <strong>16 or older</strong> to have an account. When you sign up you confirm that you are.</li>
          <li>An account is for one person. Keep your password to yourself and tell us if you think someone else has used your account.</li>
          <li>Give an email address you can read: it is how you get back in if you forget your password.</li>
          <li>You can delete your account at any time in Menu → Your data and account. Deleting is immediate and cannot be undone.</li>
        </ul>
        <p>
          <strong>Pages.</strong> You may create pages: accounts that are not a person, for publishing. A page is
          always shown as a page and must never pretend to be a person. You are responsible for everything your
          pages post, send and do, as you are for your own account, and these terms and the Community Rules apply to
          them. If a page is run with AI, you must switch on its “run with AI” mark. We may limit how many pages an
          account can create, and we may suspend or remove a page on its own. Deleting your account deletes the
          pages only you manage.
        </p>
      </LegalSection>

      <LegalSection title="3. What the app is, and is not">
        <p>
          {APP_WORDMARK} is a place to keep track of your own life: what you eat, how you train, and what you choose to
          share with others. It works from what you enter.
        </p>
        <ul>
          <li><strong>It is not medical, nutritional, fitness or financial advice.</strong> Calorie targets, strength levels and similar figures are estimates, and the app marks them as such. The Money coach says what it would do with your figures; it is an AI, not a licensed adviser, it can be wrong, and the decision is yours. Talk to a doctor or another qualified person before changing your diet or training, especially if you have a health condition.</li>
          <li>Food facts come from you, from other members and from public sources such as Open Food Facts. They can be wrong. Check a label when it matters.</li>
          <li>What another member posts is theirs, not ours, and we do not check it for accuracy.</li>
        </ul>
      </LegalSection>

      <LegalSection title="4. Your content">
        <ul>
          <li>What you enter and post stays yours.</li>
          <li>You give us permission to store it and show it to the people you chose (only you, your friends, everyone, or the people you sent a link to), for as long as it is in the app. We need that permission to run the service; we do not use it for anything else.</li>
          <li>Only post what you have the right to post. Do not post other people’s private information or photos of them without their agreement.</li>
          <li>When someone saves a food, an exercise or a plan from your post, that copy is theirs and stays with them if you delete the post or your account. It no longer carries your name once your account is deleted.</li>
        </ul>
      </LegalSection>

      <LegalSection title="5. How we keep the app safe">
        <ul>
          <li>Everyone follows the <Link href="/rules">Community Rules</Link>.</li>
          <li>Photos and video stills that other people can see are checked automatically before they are shown. Posts can be reported by any member.</li>
          <li>A reported post, or one the automatic check flags, may be hidden and is looked at by a person on our side, who can see it whatever audience you chose.</li>
          <li>We may remove content that breaks these terms or the rules, and suspend or close an account that does so seriously or repeatedly. If you think we got it wrong, write to <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</li>
        </ul>
        <p>
          <strong>These are efforts, not a guarantee.</strong> We do not look at everything people post before it
          appears, automatic checks miss things, and a report takes time to reach a person. We do not promise that
          nothing harmful, wrong or offensive will ever appear in the app.
        </p>
      </LegalSection>

      <LegalSection title="6. Connecting an AI assistant or another app">
        <p>
          You can let an AI assistant or a Shortcut on your phone read and add to your data. That is your choice: you
          start it, you can end it in the app at any time, and what that assistant or app does with what it reads is
          between you and its provider.
        </p>
        <p>
          You can also let an assistant manage your pages. It may act only as a page marked “run with AI”, there are
          daily limits on what it may do. What an assistant does as your page is done by you: you answer for it as for
          anything else the page posts.
        </p>
      </LegalSection>

      <LegalSection title="7. Free, Plus and paying">
        <p>
          Tracking, social features and messages are free. <strong>Plus</strong> is an optional subscription, paid monthly or yearly,
          that adds more of the AI features (meal photos read by AI with no monthly or daily limit, more of the AI coach). What each includes,
          and the price, are on the <Link href="/pricing">pricing page</Link> and are always shown before you pay.
        </p>
        <ul>
          <li>
            <strong>Our reseller (on the web).</strong> Our order process is conducted by our online reseller Paddle.com. Paddle.com is
            the Merchant of Record for all our orders. Paddle provides all customer service inquiries and handles
            returns. Paddle&rsquo;s own buyer terms apply to the purchase.
          </li>
          <li>
            <strong>Renewal and cancelling.</strong> Plus renews every month, or every year on the yearly plan, until you
            cancel. Cancel any time from Menu → AI this month → Manage subscription; it then runs to the end of the month
            or year you paid for and does not renew.
          </li>
          <li>
            <strong>Refunds.</strong> If Plus is not for you, ask for a refund within 14 days of your first payment and you
            get all of it back. Later payments are not refunded for the part of a month or year already started, unless the law
            where you live says otherwise.
          </li>
          <li>
            <strong>The free week.</strong> Each account can try Plus free for a week, once. It starts a subscription: you
            give a card at the start, nothing is charged during the week, and the first month (or year, on the yearly
            plan) is charged when the week ends unless you cancel before then, in the same place (Menu → AI this month → Manage subscription). The
            length of the free period, the price and the day of the first charge are shown before you start. You can also
            skip the free week and pay for Plus straight away.
          </li>
          <li>
            <strong>Price changes.</strong> We tell you at least 30 days before a new price applies to your subscription;
            you can cancel before it does.
          </li>
          <li>
            <strong>Allowances.</strong> Plus includes meal photos with no monthly or daily limit, and the AI coach&rsquo;s
            monthly credits (below), shown in Menu → AI this month. Free includes a few of each. What is free now will not
            be taken away from accounts without notice.
          </li>
          <li id="fair-use">
            <strong>Fair use.</strong> The AI features are for your own use. To protect the service for everyone, we may
            slow down or limit very rapid or automated use, for a short while or, if it continues, for longer.
          </li>
          <li id="credits">
            <strong>Coach credits.</strong> The AI coach is two coaches: the head coach and a lighter assistant coach.
            On Plus the assistant coach answers first and passes what needs more thought to the head coach.
            Their answers use <em>credits</em>; a longer or deeper answer uses more, and the assistant coach&rsquo;s
            answers use fewer. Plus includes a number of credits each month. They are renewed on the 1st of each month
            and unused ones do not carry over. When they run out, the assistant coach keeps answering from its own
            monthly allowance until the 1st. On Plus you can also buy more credits (on the web, and in the iPhone app).
            Bought credits are used after the month&rsquo;s credits, last 12 months from the day you buy them and then
            expire. Credits are only for the AI coach: they have no cash value, cannot be transferred or exchanged, and
            are not refunded when they expire, when Plus ends or when you delete your account.
          </li>
          <li>
            <strong>Buying credits on the web, and your right of withdrawal.</strong> Credits are added to your account as
            soon as the payment is confirmed. If you live in the EU or the UK you normally have 14 days to withdraw from a
            purchase; because credits are digital content supplied at once, you are asked to agree that they are supplied
            straight away and that you then lose that right, and you cannot buy them without agreeing. You can still ask
            for a refund of a purchase you have not used any of within 14 days, through Paddle; any refund removes the
            credits of that purchase that are left. Credits bought in the iPhone app are sold by Apple, and refunds for them
            go through Apple.
          </li>
          <li>
            <strong>In the iPhone and Android apps.</strong> Plus bought inside an app is sold by Apple (the App Store)
            or Google (Google Play) under their terms and charged to your Apple ID or Google account when you confirm.
            It renews automatically at the same price unless you cancel at least 24 hours before the end of the current
            period, in your App Store or Google Play subscriptions; cancelling there, any refund and the store&rsquo;s
            own free trial (one per Apple ID or Google account, as the store decides) all go through Apple or Google,
            not through us. Deleting your LifePortal account does not cancel it. The free week above is the web&rsquo;s;
            in the apps the store&rsquo;s trial takes its place, and its length and the first charge are shown in the
            store&rsquo;s own sheet before you confirm. For an app purchase made through Apple, this agreement is
            between you and us, not Apple, and Apple&rsquo;s standard licence terms for apps also apply.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="8. Who is responsible for what">
        <p>
          <strong>You are responsible</strong> for what you post, for how you use the app, and for the decisions you
          make with what it shows you.
        </p>
        <p>
          <strong>We are not responsible</strong> for what other members post, say or do, in the app or outside it; for
          content our checks did not catch; for food facts and other information that comes from members or from
          outside sources; for what an assistant or another app you connected does; or for the services of other
          companies the app relies on.
        </p>
        <p>
          <strong>We answer only for actual, direct harm that we ourselves cause</strong> by breaking these terms or the
          law deliberately or through gross negligence, and only to the extent the law requires. We are not liable for
          indirect losses, lost data, lost income or lost opportunity.
        </p>
        <p>
          The app is provided as it is. We work to keep it running and your data safe, but it may be slow, change, or
          be unavailable for a time, and a feature may be removed. Keep your own copy of anything you cannot afford to
          lose: Menu → Your data and account gives you all of it as a file.
        </p>
        <p>
          Nothing here limits rights the law gives you and that cannot be signed away, including under the consumer and
          data protection law of your country.
        </p>
      </LegalSection>

      <LegalSection title="9. Changes to these terms">
        <p>
          When these terms change in a way that matters, we say so in the app or by email before the change takes
          effect. If you keep using the app after that, you accept the new terms. If you do not, you can delete your
          account.
        </p>
      </LegalSection>

      <LegalSection title="10. Law and disputes">
        <p>
          These terms are governed by the law of Georgia, and disputes are decided by the courts of Georgia. If you
          live in another country, you keep the protection its consumer law gives you and that cannot be signed away.
          Write to us first: most things can be settled by a message.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
