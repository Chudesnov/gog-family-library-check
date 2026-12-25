import type { Lang } from './texts';

/** The userscript's list (a test compares them): Russian name, then Latin spellings, the first one is shown outside Russian. */
export const NAMES = `
	Александр Alexander Aleksandr, Александра Alexandra Aleksandra, Алексей Alexey Aleksey Alexei, Алёна Alena Alyona,
	Алина Alina, Алиса Alisa Alice, Алла Alla, Алёша Alyosha Alesha, Анастасия Anastasia Anastasiya, Анатолий Anatoly Anatoliy,
	Ангелина Angelina, Андрей Andrey Andrei, Анна Anna, Антон Anton, Аня Anya, Аркадий Arkady, Арсений Arseny Arseniy,
	Артём Artem Artyom, Артур Artur Arthur, Ася Asya, Богдан Bogdan, Борис Boris, Боря Borya, Вадим Vadim,
	Валентин Valentin, Валентина Valentina, Валерий Valery Valeriy, Валерия Valeria Valeriya, Валя Valya, Ваня Vanya,
	Варвара Varvara, Варя Varya, Василий Vasily Vasiliy, Вася Vasya, Вера Vera, Вероника Veronika Veronica, Виктор Viktor Victor,
	Виктория Viktoria Victoria Viktoriya, Вика Vika, Виталий Vitaly Vitaliy, Витя Vitya, Влад Vlad, Владимир Vladimir,
	Владислав Vladislav, Вова Vova, Вячеслав Vyacheslav, Галина Galina, Галя Galya, Геннадий Gennady Gennadiy,
	Георгий Georgy Georgiy, Глеб Gleb, Григорий Grigory Grigoriy, Гриша Grisha, Даниил Daniil, Данила Danila, Даня Danya,
	Даша Dasha, Дарья Daria Darya, Денис Denis, Дима Dima, Дмитрий Dmitry Dmitriy Dmitri, Ева Eva, Евгений Evgeny Evgeniy Eugene,
	Евгения Evgenia Evgeniya, Егор Egor Yegor, Екатерина Ekaterina, Елена Elena, Елизавета Elizaveta, Женя Zhenya, Жанна Zhanna,
	Захар Zakhar, Зоя Zoya, Иван Ivan, Игорь Igor, Илья Ilya Ilia, Инна Inna, Ира Ira, Ирина Irina, Катя Katya, Кирилл Kirill,
	Константин Konstantin, Костя Kostya, Кристина Kristina Christina, Ксения Ksenia Kseniya, Ксюша Ksyusha, Лариса Larisa,
	Лев Lev, Лена Lena, Леонид Leonid, Лёша Lyosha Lesha, Лида Lida, Лидия Lidia Lidiya, Лиза Liza Lisa, Люба Lyuba,
	Любовь Lyubov, Людмила Lyudmila Ludmila, Люда Lyuda, Макс Max Maks, Максим Maxim Maksim, Маргарита Margarita, Марина Marina,
	Мария Maria Mariya, Марк Mark, Матвей Matvey, Маша Masha, Михаил Mikhail, Миша Misha, Надежда Nadezhda, Надя Nadya,
	Настя Nastya, Наталья Natalia Natalya, Наташа Natasha, Никита Nikita, Николай Nikolay Nikolai, Коля Kolya, Нина Nina,
	Оксана Oksana, Олег Oleg, Олеся Olesya, Ольга Olga, Оля Olya, Павел Pavel, Паша Pasha, Пётр Petr Pyotr, Петя Petya,
	Полина Polina, Рита Rita, Роман Roman, Рома Roma, Руслан Ruslan, Саша Sasha, Света Sveta, Светлана Svetlana, Семён Semyon Semen,
	Сергей Sergey Sergei, Серёжа Seryozha, Слава Slava, Соня Sonya, София Sofia, Софья Sofya, Станислав Stanislav, Стас Stas,
	Степан Stepan, Таня Tanya, Татьяна Tatiana Tatyana, Тимофей Timofey, Тимур Timur, Толя Tolya, Ульяна Ulyana, Фёдор Fedor Fyodor,
	Федя Fedya, Юлия Yulia Julia Yuliya, Юля Yulya, Юра Yura, Юрий Yury Yuri Yuriy, Яна Yana, Ярослав Yaroslav`
	.split(',').map((entry) => entry.trim().split(' '));

const normalize = (name: string) => name.trim().toLowerCase().replaceAll('ё', 'е');

/** "Анна" -> "Анны". Same rules as in the userscript; Latin and unusual names stay as they are. */
export function genitive(name: string): string {
	if (!/^[А-ЯЁ][а-яё]+$/.test(name)) return name;
	const irregular: Record<string, string> = { Лев: 'Льва', Любовь: 'Любови', Павел: 'Павла', Пётр: 'Петра' };
	if (irregular[name]) return irregular[name];
	const stem = name.slice(0, -1);
	if (name.endsWith('а')) return stem + (/[гкхжчшщ]$/.test(stem) ? 'и' : 'ы');
	if (name.endsWith('я')) return `${stem}и`;
	if (/[йь]$/.test(name)) return `${stem}я`;
	return /[бвгджзклмнпрстфхцчшщ]$/.test(name) ? `${name}а` : name;
}

/** The name as the texts of this language expect it. */
export function localName(name: string, lang: Lang): string {
	const known = NAMES.find((forms) => forms.some((form) => normalize(form) === normalize(name)));
	if (lang === 'ru') return genitive(known?.[0] ?? name);
	return known?.[1] ?? name;
}
