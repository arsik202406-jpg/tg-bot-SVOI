import { ChevronDown, MessageCircle } from 'lucide-react';
import { useState } from 'react';
import { haptic, openLink } from '../tg';

/** Часті запитання на головній. Відповіді збігаються з правилами в боті («Як усе працює»). */
export default function Faq({ minPax, manager }: { minPax: number; manager: string }) {
  const [open, setOpen] = useState<number | null>(null);
  const items: [string, string][] = [
    ['Як і коли платити?', 'Водію при посадці: готівкою або переказом. Бронювання в застосунку безкоштовне. Для поїздок на 2–3 дні передоплата потрібна лише за готель.'],
    ['Що входить у ціну?', 'Дорога від дому і назад та всі дорожні збори. У турах на кілька днів — ще готель і сніданок. Квитки в музеї, на кораблики та в терми кожен купує сам.'],
    ['Звідки ви забираєте?', 'Від вашого дому: Саарланд, Трір, Люксембург. Інші міста по дорозі — за домовленістю. Точний час напишемо напередодні ввечері.'],
    ['А якщо група не збереться?', `Їдемо, коли є від ${minPax} людей. Якщо когось бракує, напишемо вам заздалегідь і запропонуємо іншу дату.`],
    ['Чи можна з дітьми?', 'Так, для дітей діє знижка. Під час бронювання вкажіть вік дитини, щоб ми підготували автокрісло.'],
    ['Що взяти з собою?', 'Паспорт і посвідку на проживання (Aufenthaltstitel) або візу, зручне взуття та невелику сумку до 10 кг.'],
    ['Як скасувати бронь?', 'Безкоштовно за 3 дні (72 години) до виїзду: кнопка «Мої» вгорі або в чаті з ботом.'],
  ];
  return (
    <section className="mt-9">
      <h2 className="t-title mb-3 px-1">Часті запитання</h2>
      <div className="card divide-y divide-line overflow-hidden">
        {items.map(([q, a], i) => (
          <div key={q}>
            <button type="button" aria-expanded={open === i} onClick={() => (haptic('select'), setOpen(open === i ? null : i))} className="t-body flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left">
              {q}
              <ChevronDown size={20} className={`shrink-0 text-accent transition-transform duration-300 ${open === i ? 'rotate-180' : ''}`} />
            </button>
            <div className={`grid transition-[grid-template-rows] duration-300 ${open === i ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
              <p className="overflow-hidden px-4 text-[15px] leading-snug font-medium text-muted">
                <span className="block pb-4">{a}</span>
              </p>
            </div>
          </div>
        ))}
      </div>
      <button type="button" onClick={() => openLink(manager)} className="t-body mt-3 flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-line py-3.5">
        <MessageCircle size={19} className="text-accent" /> Поставити своє запитання
      </button>
    </section>
  );
}
